import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { orders, payments } from '@/db/schema';
import { deleteHeldClaimsAndEnqueueWaitlist } from '@/modules/booking';
import { lockPendingResaleForRelease, releasePendingResaleListingWrite } from '@/modules/booking/hold-tx';
import { enqueue } from '@/modules/outbox';

export async function releasePendingOrderOnCancelTx(tdb: Db, raceDayId: number, orderId: number): Promise<boolean> {
  const ref = (await queryRows<{ user_id: string | null; resale_listing_id: number | null }>(
    tdb, sql`SELECT user_id, resale_listing_id FROM orders WHERE id = ${orderId}`,
  ))[0];
  if (!ref) return false;
  const refListingId = ref.resale_listing_id === null ? null : Number(ref.resale_listing_id);
  const ticketIds = refListingId !== null
    ? (await queryRows<{ ticket_id: number }>(tdb, sql`SELECT ticket_id FROM resale_listings WHERE id = ${refListingId}`)).map((r) => Number(r.ticket_id))
    : [];
  const dayRows = await queryRows<{ race_day_id: number }>(
    tdb, sql`SELECT DISTINCT race_day_id FROM order_items WHERE order_id = ${orderId} ORDER BY race_day_id ASC`,
  );
  const allDayIds = [...new Set([raceDayId, ...dayRows.map((r) => Number(r.race_day_id))])].sort((a, b) => a - b);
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
  await tdb.execute(sql`SELECT race_day_id, seat_id FROM seat_claims WHERE order_id = ${orderId} AND state = 'held' ORDER BY race_day_id, seat_id FOR UPDATE`);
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
    excludeRaceDayId: raceDayId,
  });
  const nextStatus = new Date(order.expires_at).getTime() <= now.getTime() ? 'expired' : 'cancelled';
  await tdb.update(orders).set({ status: nextStatus }).where(eq(orders.id, orderId));
  if (lockedResale) {
    await releasePendingResaleListingWrite(tdb, orderId, lockedResale.listingId, 'cancelled_by_system', now);
  }
  return true;
}
