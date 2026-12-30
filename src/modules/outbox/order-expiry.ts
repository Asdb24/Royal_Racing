import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { orders, payments } from '@/db/schema';
import { lockHeldClaimsInOrder } from '@/modules/booking/hold-tx';
import { enqueue } from './enqueue';
import { lockExpiredOrderResale, releaseExpiredOrderResaleListing } from './resale-order-expiry';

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

/** `endNowFor` ends the order before its time runs out, and only for the customer it belongs to. */
async function lockAndExpireOrderTx(tdb: Db, orderId: number, endNowFor?: string): Promise<boolean> {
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
    await queryRows<{ id: number; user_id: string | null; status: string; expires_at: Date | string; is_demo: boolean; resale_listing_id: number | null }>(
      tdb,
      sql`SELECT id, user_id, status, expires_at, is_demo, resale_listing_id FROM orders WHERE id = ${orderId} FOR UPDATE`,
    )
  )[0];
  if (!order || order.status !== 'pending') return false;
  if (endNowFor !== undefined && order.user_id !== endNowFor) return false;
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
  await lockHeldClaimsInOrder(tdb, orderId);
  const lockedListingId = order.resale_listing_id === null ? null : Number(order.resale_listing_id);
  const lockedResale = await lockExpiredOrderResale(tdb, lockedListingId);
  const now = new Date((await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  if (new Date(order.expires_at).getTime() > now.getTime()) {
    if (endNowFor === undefined) return false;
    await tdb.update(orders).set({ expiresAt: now }).where(eq(orders.id, orderId));
  }
  await expireOrderClaimsAndWaitlist(tdb, orderId, order.is_demo === true, openPayments);
  if (lockedListingId !== null && lockedListingId === refListingId) {
    await releaseExpiredOrderResaleListing(tdb, orderId, lockedResale, now);
  }
  return true;
}

async function expireOnePendingOrder(db: Db, orderId: number, endNowFor?: string): Promise<boolean> {
  return db.transaction((tx) => lockAndExpireOrderTx(tx as unknown as Db, orderId, endNowFor));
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

/** Ends a customer's own unpaid order now, exactly as the sweep would have done once its time ran out. */
export async function expirePendingOrderEarly(db: Db, orderId: number, userId: string): Promise<boolean> {
  return expireOnePendingOrder(db, orderId, userId);
}
