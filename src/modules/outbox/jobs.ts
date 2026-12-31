import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { cleanupImportPreviews } from './import-preview-cleanup';
import { expirePendingOrders } from './order-expiry';
import { cleanupRateLimits } from './rate-limit-cleanup';
import { runOutbox } from './run';
import { expirePendingTransfers } from './transfer-expiry';
import type { OutboxHandlers, RunJobsResult } from './types';

export async function findCancelledRaceDaysNeedingRefund(db: Db): Promise<number[]> {
  const rows = await queryRows<{ id: number }>(
    db,
    sql`
      SELECT rd.id
      FROM race_days rd
      WHERE rd.status = 'cancelled'
        AND (
          EXISTS (SELECT 1 FROM tickets t WHERE t.race_day_id = rd.id AND t.status IN ('valid', 'used'))
          OR EXISTS (
            SELECT 1 FROM orders o
            WHERE o.status = 'pending'
              AND EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.race_day_id = rd.id)
          )
          OR EXISTS (
            SELECT 1 FROM order_add_ons oa
            JOIN race_day_add_ons rdao ON rdao.id = oa.race_day_add_on_id
            JOIN orders o ON o.id = oa.order_id
            WHERE rdao.race_day_id = rd.id AND o.status IN ('paid', 'partially_refunded') AND oa.cancelled_at IS NULL
          )
          OR EXISTS (
            SELECT 1 FROM lotteries l
            WHERE l.race_day_id = rd.id AND l.status IN ('scheduled', 'open', 'claim_window')
          )
          OR EXISTS (
            SELECT 1 FROM lottery_entries le
            WHERE le.race_day_id = rd.id AND le.status IN ('submitted', 'won')
          )
          OR EXISTS (
            SELECT 1 FROM waitlist_entries we
            WHERE we.race_day_id = rd.id AND we.status IN ('waiting', 'offered')
          )
          OR EXISTS (
            SELECT 1 FROM seat_claims sc
            WHERE sc.race_day_id = rd.id AND sc.state = 'waitlist_held'
          )
          OR EXISTS (
            SELECT 1 FROM resale_listings rl
            WHERE rl.race_day_id = rd.id AND rl.status IN ('listed', 'held')
          )
          OR EXISTS (
            SELECT 1 FROM package_race_days prd
            JOIN packages p ON p.id = prd.package_id
            WHERE prd.race_day_id = rd.id AND p.status = 'on_sale'
          )
        )
      ORDER BY rd.id
    `,
  );
  return rows.map((r) => Number(r.id));
}

type OnGeneralSaleOpenedHook = (
  tdb: Db,
  input: { raceDayId: number; version: number; dedupeSuffix: string; actorIsDemo?: boolean },
) => Promise<void>;

export interface RunJobsDeps {
  handlers: OutboxHandlers;
  cancelRaceDay?: (raceDayId: number) => Promise<void>;
  ballotJobs?: {
    openScheduledLotteries: () => Promise<number>;
    drawDueLotteries: (opts?: { onGeneralSaleOpened?: OnGeneralSaleOpenedHook }) => Promise<number>;
    finalizeExpiredLotteries: (opts?: { onGeneralSaleOpened?: OnGeneralSaleOpenedHook }) => Promise<number>;
  };
  onGeneralSaleOpened?: OnGeneralSaleOpenedHook;
  waitlistJobs?: {
    advanceAllWaitlists: () => Promise<{
      standsProcessed: number;
      totalOffered: number;
      totalExpiredOffers: number;
    }>;
  };
  resaleJobs?: {
    expireResaleListings: () => Promise<number>;
  };
  limit?: number;
  secretsToRedact?: readonly string[];
}

export async function runJobs(db: Db, deps: RunJobsDeps): Promise<RunJobsResult> {
  const openedLotteries = deps.ballotJobs ? await deps.ballotJobs.openScheduledLotteries() : 0;
  const drawnLotteries = deps.ballotJobs
    ? await deps.ballotJobs.drawDueLotteries({ onGeneralSaleOpened: deps.onGeneralSaleOpened })
    : 0;
  const expiredLotteries = deps.ballotJobs
    ? await deps.ballotJobs.finalizeExpiredLotteries({ onGeneralSaleOpened: deps.onGeneralSaleOpened })
    : 0;
  const expiredOrders = await expirePendingOrders(db);
  const expiredResaleListings = deps.resaleJobs ? await deps.resaleJobs.expireResaleListings() : 0;
  const expiredTransfers = await expirePendingTransfers(db);
  const cleanedImportPreviews = await cleanupImportPreviews(db);
  const cleanedRateLimits = await cleanupRateLimits(db);
  let cancelledRaceDays = 0;
  if (deps.cancelRaceDay) {
    const raceDayIds = await findCancelledRaceDaysNeedingRefund(db);
    for (const raceDayId of raceDayIds) {
      try {
        await deps.cancelRaceDay(raceDayId);
        cancelledRaceDays++;
      } catch (err) {
        console.error(`reconcileCancelledRaceDays failed raceDayId=${raceDayId}:`, err instanceof Error ? err.name : 'UnknownError');
      }
    }
  }
  const waitlist = deps.waitlistJobs ? await deps.waitlistJobs.advanceAllWaitlists() : undefined;
  const outboxResult = await runOutbox(db, deps.handlers, {
    limit: deps.limit ?? 50,
    secretsToRedact: deps.secretsToRedact,
  });
  return {
    openedLotteries,
    drawnLotteries,
    expiredLotteries,
    expiredOrders,
    ...(deps.resaleJobs ? { expiredResaleListings } : {}),
    expiredTransfers,
    cancelledRaceDays,
    cleanedImportPreviews,
    cleanedRateLimits,
    ...(waitlist ? { waitlist } : {}),
    outbox: outboxResult,
  };
}
