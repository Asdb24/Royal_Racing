import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { orders, payments } from '@/db/schema';
import { enqueue } from './enqueue';
import { cleanupImportPreviews } from './import-preview-cleanup';
import { cleanupRateLimits } from './rate-limit-cleanup';
import { lockExpiredOrderResale, releaseExpiredOrderResaleListing } from './resale-order-expiry';
import { runOutbox } from './run';
import { expirePendingTransfers } from './transfer-expiry';
import type { OutboxHandlers, RunJobsResult } from './types';

async function expireOrderClaimsAndWaitlist(
  tdb: Db,
  orderId: number,
  isDemo: boolean,
  openPayments: ReadonlyArray<{ id: number; gateway: 'stripe' | 'simulator'; gateway_ref: string }>,
): Promise<void> {
  for (const payment of openPayments) {
    const paymentId = Number(payment.id);
    await tdb.update(payments).set({ status: 'expired' }).where(eq(payments.id, paymentId));
    await enqueue(tdb, {
      kind: 'expire_payment',
      payload: { paymentId, gateway: payment.gateway, gatewayRef: payment.gateway_ref },
      dedupeKey: `expire_payment:${paymentId}`,
    });
  }
  const releasedStands = await queryRows<{ race_day_id: number; stand_id: number }>(
    tdb,
    sql`
      WITH deleted AS (
        DELETE FROM seat_claims WHERE order_id = ${orderId} AND state = 'held'
        RETURNING race_day_id, seat_id
      )
      SELECT DISTINCT d.race_day_id, s.stand_id
      FROM deleted d JOIN seats s ON s.id = d.seat_id
      ORDER BY d.race_day_id ASC, s.stand_id ASC
    `,
  );
  for (const st of releasedStands) {
    const rdId = Number(st.race_day_id);
    const stId = Number(st.stand_id);
    await enqueue(tdb, {
      kind: 'advance_waitlist',
      payload: { raceDayId: rdId, standId: stId, isDemo },
      dedupeKey: `advance_waitlist:${rdId}:${stId}:expire:${orderId}`,
    });
  }
  await tdb.update(orders).set({ status: 'expired' }).where(eq(orders.id, orderId));
}

async function lockAndExpireOrderTx(tdb: Db, orderId: number): Promise<boolean> {
  const ref = (
    await queryRows<{ race_day_id: number; user_id: string | null; resale_listing_id: number | null }>(
      tdb,
      sql`SELECT race_day_id, user_id, resale_listing_id FROM orders WHERE id = ${orderId}`,
    )
  )[0];
  if (!ref) return false;
  const refListingId = ref.resale_listing_id === null ? null : Number(ref.resale_listing_id);
  const dayRows = await queryRows<{ race_day_id: number }>(
    tdb,
    sql`SELECT DISTINCT race_day_id FROM order_items WHERE order_id = ${orderId} ORDER BY race_day_id ASC`,
  );
  const allDayIds = [...new Set([Number(ref.race_day_id), ...dayRows.map((r) => Number(r.race_day_id))])].sort((a, b) => a - b);
  // Canonical lock order: 1 race_days -> 5 users -> 6 orders -> 7 payments -> 9 seats -> 10 seat_claims -> 11 tickets -> 13 resale_listings
  await tdb.execute(sql`SELECT id FROM race_days WHERE id IN (${sql.join(allDayIds.map((id) => sql`${id}::int`), sql`, `)}) ORDER BY id ASC FOR SHARE`);
  if (ref.user_id) {
    await tdb.execute(sql`SELECT id FROM users WHERE id = ${ref.user_id} FOR UPDATE`);
  }
  const order = (
    await queryRows<{ id: number; status: string; expires_at: Date | string; is_demo: boolean; resale_listing_id: number | null }>(
      tdb,
      sql`SELECT id, status, expires_at, is_demo, resale_listing_id FROM orders WHERE id = ${orderId} FOR UPDATE`,
    )
  )[0];
  if (!order || order.status !== 'pending') return false;
  const openPayments = await queryRows<{ id: number; gateway: 'stripe' | 'simulator'; gateway_ref: string }>(
    tdb,
    sql`SELECT id, gateway, gateway_ref FROM payments WHERE order_id = ${orderId} AND status = 'open' ORDER BY id FOR UPDATE`,
  );
  const seatRows = await queryRows<{ seat_id: number }>(
    tdb,
    sql`SELECT DISTINCT seat_id FROM order_items WHERE order_id = ${orderId} ORDER BY seat_id`,
  );
  if (seatRows.length > 0) {
    const idList = sql.join(seatRows.map((r) => sql`${Number(r.seat_id)}::int`), sql`, `);
    await tdb.execute(sql`SELECT id FROM seats WHERE id IN (${idList}) ORDER BY id FOR NO KEY UPDATE`);
  }
  await tdb.execute(sql`SELECT race_day_id, seat_id FROM seat_claims WHERE order_id = ${orderId} AND state = 'held' ORDER BY race_day_id, seat_id FOR UPDATE`);
  const lockedListingId = order.resale_listing_id === null ? null : Number(order.resale_listing_id);
  const lockedResale = await lockExpiredOrderResale(tdb, lockedListingId);
  const now = new Date((await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  if (new Date(order.expires_at).getTime() > now.getTime()) return false;
  await expireOrderClaimsAndWaitlist(tdb, orderId, order.is_demo === true, openPayments);
  if (lockedListingId !== null && lockedListingId === refListingId) {
    await releaseExpiredOrderResaleListing(tdb, orderId, lockedResale, now);
  }
  return true;
}

async function expireOnePendingOrder(db: Db, orderId: number): Promise<boolean> {
  return db.transaction((tx) => lockAndExpireOrderTx(tx as unknown as Db, orderId));
}

export async function expirePendingOrders(db: Db, limit = 100): Promise<number> {
  const candidates = await queryRows<{ id: number }>(
    db,
    sql`
      SELECT id FROM orders
      WHERE status = 'pending' AND expires_at <= clock_timestamp()
      ORDER BY id LIMIT ${limit}
    `,
  );
  let expiredCount = 0;
  for (const row of candidates) {
    try {
      if (await expireOnePendingOrder(db, Number(row.id))) expiredCount++;
    } catch (err) {
      console.error(`expirePendingOrders failed orderId=${row.id}:`, err instanceof Error ? err.name : 'UnknownError');
    }
  }
  return expiredCount;
}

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
