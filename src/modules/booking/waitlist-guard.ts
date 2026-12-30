import { sql, type SQL } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { outbox } from '@/db/schema';
import { RollbackError } from './hold-persist';
import type { HoldError } from './types';

export interface RaceDayStandPair {
  raceDayId: number;
  standId: number;
}

export function dedupeStandPairs(pairs: ReadonlyArray<RaceDayStandPair>): RaceDayStandPair[] {
  const seen = new Set<string>();
  const out: RaceDayStandPair[] = [];
  for (const p of pairs) {
    const key = `${p.raceDayId}:${p.standId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ raceDayId: p.raceDayId, standId: p.standId });
  }
  out.sort((a, b) => a.raceDayId - b.raceDayId || a.standId - b.standId);
  return out;
}

function unnestPairsSql(pairs: ReadonlyArray<RaceDayStandPair>): SQL {
  const rdList = sql.join(pairs.map((p) => sql`${p.raceDayId}::int`), sql`, `);
  const stList = sql.join(pairs.map((p) => sql`${p.standId}::int`), sql`, `);
  return sql`unnest(ARRAY[${rdList}]::int[], ARRAY[${stList}]::int[]) AS p(race_day_id, stand_id)`;
}

export async function lockRaceDayStandsForShare(
  tx: Db,
  pairs: ReadonlyArray<RaceDayStandPair>,
): Promise<number[]> {
  const unique = dedupeStandPairs(pairs);
  if (unique.length === 0) return [];
  const rows = await queryRows<{ id: number }>(
    tx,
    sql`
      SELECT rds.id
      FROM race_day_stands rds
      JOIN ${unnestPairsSql(unique)}
        ON p.race_day_id = rds.race_day_id AND p.stand_id = rds.stand_id
      ORDER BY rds.id ASC
      FOR SHARE OF rds
    `,
  );
  return rows.map((r) => Number(r.id));
}

export async function findWaitlistBlockedStands(
  tx: Db,
  pairs: ReadonlyArray<RaceDayStandPair>,
  opts?: { actorIsDemo?: boolean },
): Promise<RaceDayStandPair[]> {
  const unique = dedupeStandPairs(pairs);
  if (unique.length === 0) return [];
  const realmClause = opts?.actorIsDemo === false ? sql`AND we.is_demo = false` : sql``;
  const rows = await queryRows<{ race_day_id: number; stand_id: number }>(
    tx,
    sql`
      SELECT DISTINCT we.race_day_id, we.stand_id
      FROM waitlist_entries we
      JOIN ${unnestPairsSql(unique)}
        ON p.race_day_id = we.race_day_id AND p.stand_id = we.stand_id
      WHERE we.status = 'waiting'
        ${realmClause}
      ORDER BY we.race_day_id ASC, we.stand_id ASC
    `,
  );
  return rows.map((r) => ({ raceDayId: Number(r.race_day_id), standId: Number(r.stand_id) }));
}

export async function assertNoWaitlistForStands(
  tx: Db,
  pairs: ReadonlyArray<RaceDayStandPair>,
  opts?: { actorIsDemo?: boolean },
): Promise<void> {
  const blocked = await findWaitlistBlockedStands(tx, pairs, opts);
  if (blocked.length > 0) {
    throw new RollbackError<HoldError>({
      code: 'WAITLIST_ACTIVE',
      standIds: [...new Set(blocked.map((b) => b.standId))].sort((a, b) => a - b),
    });
  }
}

export async function lockUserForHoldWithMeta(
  tx: Db,
  userId: string,
): Promise<{ emailVerified: boolean; isDemo: boolean } | null> {
  const rows = await queryRows<{ email_verified: boolean; is_demo: boolean }>(
    tx,
    sql`SELECT email_verified, is_demo FROM users WHERE id = ${userId} FOR UPDATE`,
  );
  const row = rows[0];
  if (!row) return null;
  return { emailVerified: row.email_verified === true, isDemo: row.is_demo === true };
}

export async function preReadStandPairsForSeats(
  db: Db,
  raceDayId: number,
  seatIds: readonly number[],
): Promise<RaceDayStandPair[]> {
  const unique = [...new Set(seatIds)].sort((a, b) => a - b);
  if (unique.length === 0) return [];
  const idList = sql.join(unique.map((id) => sql`${id}::int`), sql`, `);
  const rows = await queryRows<{ stand_id: number }>(
    db,
    sql`SELECT DISTINCT stand_id FROM seats WHERE id IN (${idList}) ORDER BY stand_id ASC`,
  );
  return rows.map((r) => ({ raceDayId, standId: Number(r.stand_id) }));
}

export async function isWaitlistOrder(tx: Db, orderId: number): Promise<boolean> {
  const rows = await queryRows<{ found: number }>(
    tx,
    sql`SELECT 1 AS found FROM waitlist_entries WHERE order_id = ${orderId} LIMIT 1`,
  );
  return rows.length > 0;
}

export async function enqueueAdvanceWaitlistForPairs(
  tx: Db,
  pairs: ReadonlyArray<RaceDayStandPair>,
  opts: { reason: string; refId: number | string; isDemo: boolean },
): Promise<void> {
  const unique = dedupeStandPairs(pairs);
  for (const pair of unique) {
    await tx
      .insert(outbox)
      .values({
        kind: 'advance_waitlist',
        payload: { raceDayId: pair.raceDayId, standId: pair.standId, isDemo: opts.isDemo },
        dedupeKey: `advance_waitlist:${pair.raceDayId}:${pair.standId}:${opts.reason}:${opts.refId}`,
      })
      .onConflictDoNothing({ target: outbox.dedupeKey });
  }
}

export async function deleteHeldClaimsAndEnqueueWaitlist(
  tx: Db,
  orderId: number,
  opts: {
    reason: string;
    refId: number | string;
    isDemo: boolean;
    onlyRaceDayIds?: readonly number[];
    excludeRaceDayId?: number;
  },
): Promise<RaceDayStandPair[]> {
  const rows = await queryRows<{ race_day_id: number; stand_id: number }>(
    tx,
    sql`
      WITH deleted AS (
        DELETE FROM seat_claims
        WHERE order_id = ${orderId} AND state = 'held'
        RETURNING race_day_id, seat_id
      )
      SELECT DISTINCT d.race_day_id, s.stand_id
      FROM deleted d
      JOIN seats s ON s.id = d.seat_id
      ORDER BY d.race_day_id ASC, s.stand_id ASC
    `,
  );
  const pairs = rows.map((r) => ({ raceDayId: Number(r.race_day_id), standId: Number(r.stand_id) }));
  const targetPairs = pairs.filter(
    (p) => p.raceDayId !== opts.excludeRaceDayId && (opts.onlyRaceDayIds?.includes(p.raceDayId) ?? true),
  );
  await enqueueAdvanceWaitlistForPairs(tx, targetPairs, {
    reason: opts.reason,
    refId: opts.refId,
    isDemo: opts.isDemo,
  });
  return pairs;
}

export async function enqueueAdvanceWaitlistForBallotClose(
  tx: Db,
  raceDayId: number,
  lottery: { id: number; isDemo: boolean },
): Promise<void> {
  const rows = await queryRows<{ stand_id: number }>(
    tx,
    sql`
      SELECT DISTINCT stand_id
      FROM waitlist_entries
      WHERE race_day_id = ${raceDayId} AND status = 'waiting' AND is_demo = ${lottery.isDemo}
      ORDER BY stand_id ASC
    `,
  );
  await enqueueAdvanceWaitlistForPairs(
    tx,
    rows.map((r) => ({ raceDayId, standId: Number(r.stand_id) })),
    { reason: 'ballot_done', refId: lottery.id, isDemo: lottery.isDemo },
  );
}

/**
 * SQL predicate for a seat that is buyable right now: no sold/waitlist_held/active-held claim,
 * and not an orphaned companion seat lacking a free adjacent wheelchair seat in the same row.
 */
export function buyableSeatConditionSql(raceDayIdExpr: SQL, nowExpr: SQL): SQL {
  return sql`
    (sc.seat_id IS NULL OR (sc.state = 'held' AND sc.expires_at <= ${nowExpr}))
    AND (
      s.type <> 'companion'
      OR EXISTS (
        SELECT 1
        FROM seats w
        LEFT JOIN seat_claims wsc
          ON wsc.race_day_id = ${raceDayIdExpr} AND wsc.seat_id = w.id
        WHERE w.stand_id = s.stand_id
          AND w.row = s.row
          AND w.type = 'wheelchair'
          AND ABS(w.number - s.number) = 1
          AND (wsc.seat_id IS NULL OR (wsc.state = 'held' AND wsc.expires_at <= ${nowExpr}))
      )
    )
  `;
}
