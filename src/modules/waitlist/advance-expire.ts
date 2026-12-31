import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isDemoMode } from '@/env';
import { enqueueAdvanceWaitlistForPairs, evaluateRaceDayOpen, getLimits, lockRaceDayForShare } from '@/modules/booking';
import { enqueue } from '@/modules/outbox';

async function readClock(tdb: Db): Promise<Date> {
  const [row] = await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`);
  return new Date(row!.now);
}

async function lockStandWaitlistClaims(
  tdb: Db,
  raceDayId: number,
  standId: number,
  entryIds: readonly number[],
  includeOrphans: boolean,
): Promise<void> {
  const idFilter =
    entryIds.length > 0
      ? sql`sc.waitlist_entry_id IN (${sql.join(entryIds.map((id) => sql`${id}::int`), sql`, `)})`
      : sql`false`;
  const orphanFilter = includeOrphans
    ? sql`OR EXISTS (
        SELECT 1 FROM waitlist_entries we
        WHERE we.id = sc.waitlist_entry_id
          AND we.status NOT IN ('waiting', 'offered')
      )`
    : sql``;
  const seatRows = await queryRows<{ seat_id: number }>(
    tdb,
    sql`
      SELECT sc.seat_id
      FROM seat_claims sc
      JOIN seats s ON s.id = sc.seat_id
      WHERE sc.race_day_id = ${raceDayId}
        AND s.stand_id = ${standId}
        AND sc.state = 'waitlist_held'
        AND (${idFilter} ${orphanFilter})
      ORDER BY sc.seat_id ASC
    `,
  );
  if (seatRows.length === 0) return;
  const seatList = sql.join(seatRows.map((r) => sql`${Number(r.seat_id)}::int`), sql`, `);
  await tdb.execute(sql`SELECT id FROM seats WHERE id IN (${seatList}) ORDER BY id ASC FOR NO KEY UPDATE`);
  await tdb.execute(
    sql`
      SELECT race_day_id, seat_id
      FROM seat_claims
      WHERE race_day_id = ${raceDayId}
        AND seat_id IN (${seatList})
        AND state = 'waitlist_held'
      ORDER BY race_day_id, seat_id
      FOR UPDATE
    `,
  );
}

async function deleteStandWaitlistClaims(
  tdb: Db,
  raceDayId: number,
  standId: number,
  entryIds: readonly number[],
  includeOrphans: boolean,
): Promise<void> {
  const idFilter =
    entryIds.length > 0
      ? sql`sc.waitlist_entry_id IN (${sql.join(entryIds.map((id) => sql`${id}::int`), sql`, `)})`
      : sql`false`;
  const orphanFilter = includeOrphans
    ? sql`OR EXISTS (
        SELECT 1 FROM waitlist_entries we
        WHERE we.id = sc.waitlist_entry_id
          AND we.status NOT IN ('waiting', 'offered')
      )`
    : sql``;
  await tdb.execute(
    sql`
      DELETE FROM seat_claims sc
      USING seats s
      WHERE sc.seat_id = s.id
        AND sc.race_day_id = ${raceDayId}
        AND s.stand_id = ${standId}
        AND sc.state = 'waitlist_held'
        AND (${idFilter} ${orphanFilter})
    `,
  );
}

export interface CloseWaitlistResult {
  cancelled: number;
  expiredWaiting: number;
  expiredOffers: number;
}

async function closeLockedStandRows(
  tdb: Db,
  lockedRows: ReadonlyArray<{ id: number; status: string; user_id: string | null }>,
  terminalStatus: 'cancelled' | 'expired',
  now: Date,
): Promise<CloseWaitlistResult> {
  if (lockedRows.length === 0) return { cancelled: 0, expiredWaiting: 0, expiredOffers: 0 };
  const idList = sql.join(lockedRows.map((r) => sql`${Number(r.id)}::int`), sql`, `);
  await tdb.execute(
    sql`
      UPDATE waitlist_entries
      SET status = ${terminalStatus}::waitlist_status, resolved_at = ${now.toISOString()}::timestamptz
      WHERE id IN (${idList})
    `,
  );
  for (const row of lockedRows) {
    if (row.user_id) {
      await enqueue(tdb, {
        kind: 'waitlist_cancelled_mail',
        payload: { entryId: Number(row.id) },
        dedupeKey: `waitlist_cancelled_mail:${Number(row.id)}`,
      });
    }
  }
  const offeredCount = lockedRows.filter((r) => r.status === 'offered').length;
  return terminalStatus === 'cancelled'
    ? { cancelled: lockedRows.length, expiredWaiting: 0, expiredOffers: 0 }
    : { cancelled: 0, expiredWaiting: lockedRows.length - offeredCount, expiredOffers: offeredCount };
}

export async function closeWaitlistForStandTx(
  tdb: Db,
  raceDayId: number,
  standId: number,
  terminalStatus: 'cancelled' | 'expired',
  opts?: { alreadyLockedStand?: boolean },
): Promise<CloseWaitlistResult> {
  if (!opts?.alreadyLockedStand) {
    await lockRaceDayForShare(tdb, raceDayId);
    await tdb.execute(
      sql`SELECT id FROM race_day_stands WHERE race_day_id = ${raceDayId} AND stand_id = ${standId} FOR UPDATE`,
    );
  }
  const activeRows = await queryRows<{ id: number }>(
    tdb,
    sql`
      SELECT id FROM waitlist_entries
      WHERE race_day_id = ${raceDayId} AND stand_id = ${standId}
        AND status IN ('waiting', 'offered')
      ORDER BY id ASC
    `,
  );
  const activeIds = activeRows.map((r) => Number(r.id));
  await lockStandWaitlistClaims(tdb, raceDayId, standId, activeIds, true);
  let lockedRows: Array<{ id: number; status: string; user_id: string | null }> = [];
  if (activeIds.length > 0) {
    const idList = sql.join(activeIds.map((id) => sql`${id}::int`), sql`, `);
    lockedRows = await queryRows<{ id: number; status: string; user_id: string | null }>(
      tdb,
      sql`
        SELECT id, status, user_id FROM waitlist_entries
        WHERE id IN (${idList}) AND status IN ('waiting', 'offered')
        ORDER BY id ASC FOR UPDATE
      `,
    );
  }
  const now = await readClock(tdb);
  await deleteStandWaitlistClaims(tdb, raceDayId, standId, activeIds, true);
  return closeLockedStandRows(tdb, lockedRows, terminalStatus, now);
}

/** The regular sweep serves real visitors only, so nothing else would call the next demo visitor. */
async function callNextDemoVisitor(tdb: Db, raceDayId: number, standId: number, expiredDemoIds: number[]): Promise<void> {
  if (expiredDemoIds.length === 0 || !isDemoMode()) return;
  await enqueueAdvanceWaitlistForPairs(tdb, [{ raceDayId, standId }], {
    reason: 'demo_offer_expired', refId: Math.max(...expiredDemoIds), isDemo: true,
  });
}

export async function expireWaitlistOffersTx(
  tdb: Db,
  raceDayId: number,
  standId: number,
): Promise<{ expiredOffers: number; closedAll: boolean; cancelled: number; expiredWaiting: number }> {
  // Canonical lock order: 1. race_days (SHARE) -> 4. race_day_stands (UPDATE) -> 9. seats -> 10. seat_claims -> 14. waitlist_entries
  const day = await lockRaceDayForShare(tdb, raceDayId);
  await tdb.execute(
    sql`SELECT id FROM race_day_stands WHERE race_day_id = ${raceDayId} AND stand_id = ${standId} FOR UPDATE`,
  );
  const now = await readClock(tdb);
  const limits = await getLimits(tdb);
  const saleState = evaluateRaceDayOpen(day, now, limits);
  if (saleState !== 'OPEN') {
    const terminalStatus = day?.status === 'cancelled' ? 'cancelled' : 'expired';
    const closed = await closeWaitlistForStandTx(tdb, raceDayId, standId, terminalStatus, {
      alreadyLockedStand: true,
    });
    return { closedAll: true, ...closed };
  }

  const nowIso = now.toISOString();
  const expiredCandidates = await queryRows<{ id: number }>(
    tdb,
    sql`
      SELECT id FROM waitlist_entries
      WHERE race_day_id = ${raceDayId} AND stand_id = ${standId}
        AND status = 'offered' AND offer_expires_at <= ${nowIso}::timestamptz
      ORDER BY id ASC
    `,
  );
  const expiredIds = expiredCandidates.map((r) => Number(r.id));
  await lockStandWaitlistClaims(tdb, raceDayId, standId, expiredIds, true);
  if (expiredIds.length === 0) {
    await deleteStandWaitlistClaims(tdb, raceDayId, standId, [], true);
    return { expiredOffers: 0, closedAll: false, cancelled: 0, expiredWaiting: 0 };
  }
  const idList = sql.join(expiredIds.map((id) => sql`${id}::int`), sql`, `);
  const locked = await queryRows<{ id: number; is_demo: boolean }>(
    tdb,
    sql`
      SELECT id, is_demo FROM waitlist_entries
      WHERE id IN (${idList}) AND status = 'offered'
      ORDER BY id ASC FOR UPDATE
    `,
  );
  const writeNow = await readClock(tdb);
  await deleteStandWaitlistClaims(tdb, raceDayId, standId, locked.map((r) => Number(r.id)), true);
  if (locked.length > 0) {
    const updList = sql.join(locked.map((r) => sql`${Number(r.id)}::int`), sql`, `);
    await tdb.execute(
      sql`
        UPDATE waitlist_entries
        SET status = 'expired'::waitlist_status, resolved_at = ${writeNow.toISOString()}::timestamptz
        WHERE id IN (${updList})
      `,
    );
  }
  await callNextDemoVisitor(tdb, raceDayId, standId, locked.filter((r) => r.is_demo).map((r) => Number(r.id)));
  return { expiredOffers: locked.length, closedAll: false, cancelled: 0, expiredWaiting: 0 };
}

export async function closeWaitlistForCancelledRaceDay(db: Db, raceDayId: number): Promise<number> {
  const stands = await queryRows<{ stand_id: number }>(
    db,
    sql`
      SELECT DISTINCT stand_id FROM (
        SELECT stand_id FROM waitlist_entries
        WHERE race_day_id = ${raceDayId} AND status IN ('waiting', 'offered')
        UNION
        SELECT s.stand_id FROM seat_claims sc
        JOIN seats s ON s.id = sc.seat_id
        WHERE sc.race_day_id = ${raceDayId} AND sc.state = 'waitlist_held'
      ) sub
      ORDER BY stand_id ASC
    `,
  );
  let totalClosed = 0;
  for (const row of stands) {
    const standId = Number(row.stand_id);
    const res = await db.transaction((tx) =>
      closeWaitlistForStandTx(tx as unknown as Db, raceDayId, standId, 'cancelled'),
    );
    totalClosed += res.cancelled;
  }
  return totalClosed;
}
