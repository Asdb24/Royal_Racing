import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { buyableSeatConditionSql, getLimits, userDayTicketCountSql } from '@/modules/booking';
import { advanceOneCandidateTx, NO_PROGRESS, type AdvanceCandidateResult } from './advance-candidate';
import { CandidateRollback } from './advance-candidate-write';
import { expireWaitlistOffersTx } from './advance-expire';
import type { AdvanceAllResult, AdvanceStandResult } from './types';

export { closeWaitlistForCancelledRaceDay, closeWaitlistForStandTx, expireWaitlistOffersTx } from './advance-expire';

/** The rollback is caught outside the transaction: catching it inside would commit half of the seats. */
async function advanceOneCandidate(
  db: Db,
  raceDayId: number,
  standId: number,
  opts: { isDemo?: boolean },
): Promise<AdvanceCandidateResult> {
  try {
    return await db.transaction((tx) => advanceOneCandidateTx(tx as unknown as Db, raceDayId, standId, opts));
  } catch (err) {
    if (err instanceof CandidateRollback) return NO_PROGRESS(err.reason);
    throw err;
  }
}

export async function advanceWaitlistForStand(
  db: Db,
  raceDayId: number,
  standId: number,
  opts?: { maxIterations?: number; isDemo?: boolean },
): Promise<AdvanceStandResult> {
  const maxIterations = Math.max(1, opts?.maxIterations ?? 50);
  const phaseA = await db.transaction((tx) =>
    expireWaitlistOffersTx(tx as unknown as Db, raceDayId, standId),
  );
  const summary: AdvanceStandResult = {
    expiredOffers: phaseA.expiredOffers,
    offered: 0,
    skippedLimit: 0,
    cancelled: phaseA.cancelled,
    expiredWaiting: phaseA.expiredWaiting,
    stoppedReason: phaseA.closedAll ? 'sales_closed' : 'empty_queue',
  };
  if (phaseA.closedAll) return summary;

  for (let i = 0; i < maxIterations; i++) {
    const step = await advanceOneCandidate(db, raceDayId, standId, { isDemo: opts?.isDemo });
    summary.offered += step.offered;
    summary.skippedLimit += step.skippedLimit;
    summary.cancelled += step.cancelled;
    summary.expiredWaiting += step.expiredWaiting;
    if (!step.progressed) {
      summary.stoppedReason = step.stoppedReason ?? 'empty_queue';
      return summary;
    }
  }
  summary.stoppedReason = 'max_iterations';
  return summary;
}

function buildReadyHeadsSql(
  salesCloseMinutes: number,
  ticketsPerDay: number,
  isDemo: boolean | undefined,
) {
  const nowSql = sql`clock_timestamp()`;
  const realmWhere =
    isDemo === true
      ? sql`AND is_demo = true
        AND NOT EXISTS (
          SELECT 1 FROM waitlist_entries w2
          WHERE w2.race_day_id = waitlist_entries.race_day_id
            AND w2.stand_id = waitlist_entries.stand_id
            AND w2.status = 'waiting'
            AND w2.is_demo = false
        )`
      : isDemo === false
        ? sql`AND is_demo = false`
        : sql``;
  return sql`
    stand_heads AS (
      SELECT DISTINCT ON (race_day_id, stand_id)
        race_day_id, stand_id, user_id, quantity, created_at
      FROM waitlist_entries
      WHERE status = 'waiting' ${realmWhere}
      ORDER BY race_day_id, stand_id, is_demo ASC, id ASC
    ),
    stand_free AS (
      SELECT h.race_day_id, h.stand_id,
        count(s.id) FILTER (WHERE ${buyableSeatConditionSql(sql`h.race_day_id`, nowSql)})::int AS free_count
      FROM stand_heads h
      JOIN seats s ON s.stand_id = h.stand_id
      LEFT JOIN seat_claims sc ON sc.race_day_id = h.race_day_id AND sc.seat_id = s.id
      GROUP BY h.race_day_id, h.stand_id
    ),
    ready_heads AS (
      SELECT h.race_day_id, h.stand_id, 1 AS priority, h.created_at AS earliest_ts
      FROM stand_heads h
      JOIN race_days rd ON rd.id = h.race_day_id
      JOIN stand_free f ON f.race_day_id = h.race_day_id AND f.stand_id = h.stand_id
      LEFT JOIN users u ON u.id = h.user_id
      LEFT JOIN lotteries l ON l.race_day_id = h.race_day_id
      WHERE rd.status = 'on_sale'
        AND (rd.first_race_at - make_interval(mins => ${salesCloseMinutes}::int)) > ${nowSql}
        AND NOT (
          l.id IS NOT NULL
          AND (l.status IN ('scheduled', 'open') OR (l.status = 'claim_window' AND l.claim_ends_at > ${nowSql}))
        )
        AND (
          f.free_count >= h.quantity
          OR (
            f.free_count > 0 AND (
              h.user_id IS NULL OR u.id IS NULL OR u.email_verified = false
              OR ${userDayTicketCountSql(sql`h.user_id`, sql`h.race_day_id`, nowSql)} + h.quantity > ${ticketsPerDay}
            )
          )
        )
    )
  `;
}

async function listCandidateWaitlistStands(
  db: Db,
  maxStands: number,
  isDemo: boolean | undefined,
) {
  const limits = await getLimits(db);
  const nowSql = sql`clock_timestamp()`;
  const readyCtes = buildReadyHeadsSql(limits.salesCloseMinutes, limits.ticketsPerDay, isDemo);
  return queryRows<{ race_day_id: number; stand_id: number }>(
    db,
    sql`
      WITH expired_offers AS (
        SELECT race_day_id, stand_id, 0 AS priority, min(offer_expires_at) AS earliest_ts
        FROM waitlist_entries
        WHERE status = 'offered' AND offer_expires_at <= ${nowSql}
        GROUP BY race_day_id, stand_id
      ),
      orphan_claims AS (
        SELECT sc.race_day_id, s.stand_id, 0 AS priority, min(sc.expires_at) AS earliest_ts
        FROM seat_claims sc
        JOIN seats s ON s.id = sc.seat_id
        JOIN waitlist_entries we ON we.id = sc.waitlist_entry_id
        WHERE sc.state = 'waitlist_held' AND we.status NOT IN ('waiting', 'offered')
        GROUP BY sc.race_day_id, s.stand_id
      ),
      closed_days AS (
        SELECT we.race_day_id, we.stand_id, 0 AS priority, min(we.created_at) AS earliest_ts
        FROM waitlist_entries we
        JOIN race_days rd ON rd.id = we.race_day_id
        WHERE we.status IN ('waiting', 'offered')
          AND (rd.status <> 'on_sale' OR (rd.first_race_at - make_interval(mins => ${limits.salesCloseMinutes}::int)) <= ${nowSql})
        GROUP BY we.race_day_id, we.stand_id
      ),
      ${readyCtes},
      combined AS (
        SELECT * FROM expired_offers
        UNION ALL SELECT * FROM orphan_claims
        UNION ALL SELECT * FROM closed_days
        UNION ALL SELECT * FROM ready_heads
      )
      SELECT race_day_id, stand_id, min(priority) AS priority, min(earliest_ts) AS earliest_ts
      FROM combined
      GROUP BY race_day_id, stand_id
      ORDER BY min(priority) ASC, min(earliest_ts) ASC, race_day_id ASC, stand_id ASC
      LIMIT ${maxStands}
    `,
  );
}

export async function advanceAllWaitlists(
  db: Db,
  opts?: { maxStands?: number; maxIterationsPerStand?: number; isDemo?: boolean },
): Promise<AdvanceAllResult> {
  const maxStands = Math.max(1, opts?.maxStands ?? 50);
  const maxIterationsPerStand = Math.max(1, opts?.maxIterationsPerStand ?? 50);
  // Default cron sweeps to real entries only so demo waiters never lock real inventory.
  const targetIsDemo = opts?.isDemo ?? false;
  const stands = await listCandidateWaitlistStands(db, maxStands, targetIsDemo);
  let totalOffered = 0;
  let totalExpiredOffers = 0;
  for (const row of stands) {
    try {
      const res = await advanceWaitlistForStand(db, Number(row.race_day_id), Number(row.stand_id), {
        maxIterations: maxIterationsPerStand,
        isDemo: targetIsDemo,
      });
      totalOffered += res.offered;
      totalExpiredOffers += res.expiredOffers;
    } catch (err) {
      console.error(
        `advanceAllWaitlists failed day=${row.race_day_id} stand=${row.stand_id}:`,
        err instanceof Error ? err.name : 'UnknownError',
      );
    }
  }
  return { standsProcessed: stands.length, totalOffered, totalExpiredOffers };
}
