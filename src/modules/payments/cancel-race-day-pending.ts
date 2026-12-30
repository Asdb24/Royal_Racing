import { eq, sql, type SQL } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { orders, payments } from '@/db/schema';
import { deleteHeldClaimsAndEnqueueWaitlist } from '@/modules/booking';
import { lockHeldClaimsInOrder, lockPendingResaleForRelease, releasePendingResaleListingWrite } from '@/modules/booking/hold-tx';
import { logEvent } from '@/lib/logger';
import { enqueue } from '@/modules/outbox';

/** `cancelledRaceDayId` is null when the race days go on and only the bundle or the resale ticket is gone. */
export async function releasePendingOrderOnCancelTx(tdb: Db, cancelledRaceDayId: number | null, orderId: number): Promise<boolean> {
  const ref = (await queryRows<{ race_day_id: number; user_id: string | null; resale_listing_id: number | null }>(
    tdb, sql`SELECT race_day_id, user_id, resale_listing_id FROM orders WHERE id = ${orderId}`,
  ))[0];
  if (!ref) return false;
  const refListingId = ref.resale_listing_id === null ? null : Number(ref.resale_listing_id);
  const ticketIds = refListingId !== null
    ? (await queryRows<{ ticket_id: number }>(tdb, sql`SELECT ticket_id FROM resale_listings WHERE id = ${refListingId}`)).map((r) => Number(r.ticket_id))
    : [];
  const dayRows = await queryRows<{ race_day_id: number }>(
    tdb, sql`SELECT DISTINCT race_day_id FROM order_items WHERE order_id = ${orderId} ORDER BY race_day_id ASC`,
  );
  const allDayIds = [...new Set([cancelledRaceDayId ?? Number(ref.race_day_id), ...dayRows.map((r) => Number(r.race_day_id))])].sort((a, b) => a - b);
  await tdb.execute(sql`SELECT id FROM race_days WHERE id IN (${sql.join(allDayIds.map((id) => sql`${id}::int`), sql`, `)}) ORDER BY id ASC FOR SHARE`);
  if (ref.user_id) await tdb.execute(sql`SELECT id FROM users WHERE id = ${ref.user_id} FOR UPDATE`);
  const order = (await queryRows<{ status: string; expires_at: Date | string; is_demo: boolean }>(
    tdb,
    sql`SELECT status, expires_at, is_demo FROM orders WHERE id = ${orderId} FOR UPDATE`,
  ))[0];
  if (!order || order.status !== 'pending') return false;

  const openPayments = await queryRows<{ id: number; gateway: 'stripe' | 'simulator'; gateway_ref: string }>(
    tdb,
    sql`SELECT id, gateway, gateway_ref FROM payments WHERE order_id = ${orderId} AND status = 'open' ORDER BY id FOR UPDATE`,
  );
  const seatRows = await queryRows<{ seat_id: number }>(tdb, sql`SELECT DISTINCT seat_id FROM order_items WHERE order_id = ${orderId} ORDER BY seat_id`);
  if (seatRows.length > 0) {
    const sList = sql.join(seatRows.map((s) => sql`${Number(s.seat_id)}::int`), sql`, `);
    await tdb.execute(sql`SELECT id FROM seats WHERE id IN (${sList}) ORDER BY id FOR NO KEY UPDATE`);
  }
  await lockHeldClaimsInOrder(tdb, orderId);
  const lockedResale = await lockPendingResaleForRelease(tdb, {
    id: orderId,
    context: { orderId, raceDayIds: allDayIds, seatIds: [], ticketIds, resaleListingId: refListingId },
  });
  const now = new Date((await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  for (const p of openPayments) {
    const paymentId = Number(p.id);
    await tdb.update(payments).set({ status: 'expired' }).where(eq(payments.id, paymentId));
    await enqueue(tdb, { kind: 'expire_payment', payload: { paymentId, gateway: p.gateway, gatewayRef: p.gateway_ref }, dedupeKey: `expire_payment:${paymentId}` });
  }
  await deleteHeldClaimsAndEnqueueWaitlist(tdb, orderId, {
    reason: 'cancel_pkg_release',
    refId: orderId,
    isDemo: order.is_demo === true,
    excludeRaceDayId: cancelledRaceDayId ?? undefined,
  });
  const nextStatus = new Date(order.expires_at).getTime() <= now.getTime() ? 'expired' : 'cancelled';
  await tdb.update(orders).set({ status: nextStatus }).where(eq(orders.id, orderId));
  if (lockedResale) {
    await releasePendingResaleListingWrite(tdb, orderId, lockedResale.listingId, 'cancelled_by_system', now);
  }
  return true;
}

function logCloseFailure(err: unknown, orderId?: number): void {
  logEvent('error', 'orders.close_pending_failed', { orderId, errorName: err instanceof Error ? err.name : 'UnknownError' });
}

/**
 * Tidies up after a cancellation that is already saved, so it reports a failure in the log and never throws.
 * Each order closes in a transaction of its own. One that fails still runs out by itself a few minutes later.
 */
async function closePendingOrders(db: Db, pending: SQL): Promise<number> {
  let closed = 0;
  let rows: { id: number }[] = [];
  try {
    rows = await queryRows<{ id: number }>(db, pending);
  } catch (err) {
    logCloseFailure(err);
  }
  for (const orderId of rows.map((r) => Number(r.id))) {
    try {
      if (await db.transaction((tx) => releasePendingOrderOnCancelTx(tx as unknown as Db, null, orderId))) closed++;
    } catch (err) {
      logCloseFailure(err, orderId);
    }
  }
  return closed;
}

export async function closePendingBundleOrders(db: Db, packageId: number): Promise<number> {
  return closePendingOrders(db, sql`SELECT id FROM orders WHERE package_id = ${packageId} AND status = 'pending' ORDER BY id ASC`);
}

/** For a refunded sale: someone may be paying for one of its tickets on the resale market. */
export async function closePendingResaleOrdersOfSeller(db: Db, sellerOrderId: number): Promise<number> {
  return closePendingOrders(db, sql`
    SELECT o.id FROM orders o
    JOIN resale_listings rl ON rl.id = o.resale_listing_id
    WHERE rl.seller_order_id = ${sellerOrderId} AND rl.status = 'cancelled_by_system' AND o.status = 'pending'
    ORDER BY o.id ASC
  `);
}
