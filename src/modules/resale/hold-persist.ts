import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { readTaxRateBps, type lockOpenPaymentsForOrder } from '@/modules/booking/hold-tx';
import { generateOrderCode } from '@/modules/booking/order-code';
import type { Currency, HeldOrder, StandCode } from '@/modules/booking';
import { enqueue } from '@/modules/outbox';
import type { HoldResaleListingInput } from './types';

export async function loadHeldResaleOrder(tdb: Db, orderId: number): Promise<HeldOrder> {
  const [o] = await queryRows<{
    id: number; code: string; expires_at: Date | string; total_minor: number; currency: Currency; resale_listing_id: number | null;
  }>(tdb, sql`SELECT id, code, expires_at, total_minor, currency, resale_listing_id FROM orders WHERE id = ${orderId}`);
  const items = await queryRows<{ race_day_id: number; seat_id: number; stand_code: StandCode; row: string; number: number; price_minor: number }>(
    tdb, sql`SELECT oi.race_day_id, oi.seat_id, st.code AS stand_code, s.row, s.number, oi.price_minor FROM order_items oi JOIN seats s ON s.id = oi.seat_id JOIN stands st ON st.id = oi.stand_id WHERE oi.order_id = ${orderId} ORDER BY oi.id ASC`,
  );
  return {
    orderId: Number(o!.id), code: o!.code, expiresAt: new Date(o!.expires_at),
    totalMinor: Number(o!.total_minor), currency: o!.currency,
    resaleListingId: o!.resale_listing_id === null ? null : Number(o!.resale_listing_id),
    items: items.map((i) => ({
      raceDayId: Number(i.race_day_id), seatId: Number(i.seat_id), standCode: i.stand_code,
      row: i.row, number: Number(i.number), priceMinor: Number(i.price_minor),
    })),
  };
}

export async function expirePrevHeldOrder(
  tdb: Db,
  prevHeldOrderId: number,
  lockedOrders: ReadonlyArray<{ id: number; status: string }>,
  openPaymentsByOrder: ReadonlyMap<number, Awaited<ReturnType<typeof lockOpenPaymentsForOrder>>>,
): Promise<void> {
  const prev = lockedOrders.find((o) => Number(o.id) === prevHeldOrderId);
  if (!prev || prev.status !== 'pending') return;
  for (const p of openPaymentsByOrder.get(prevHeldOrderId) ?? []) {
    await tdb.execute(sql`UPDATE payments SET status = 'expired'::payment_status WHERE id = ${p.id}`);
    await enqueue(tdb, {
      kind: 'expire_payment', payload: { paymentId: p.id, gateway: p.gateway, gatewayRef: p.gatewayRef },
      dedupeKey: `expire_payment:${p.id}`,
    });
  }
  await tdb.execute(sql`UPDATE orders SET status = 'expired'::order_status WHERE id = ${prevHeldOrderId}`);
}

export async function insertResaleHoldOrder(
  tdb: Db,
  input: HoldResaleListingInput,
  listing: { id: number; race_day_id: number; stand_id: number; seat_id: number; ask_price_minor: number; currency: Currency },
  seat: { standCode: StandCode; row: string; number: number },
  buyerIsDemo: boolean,
  expiresAt: Date,
  now: Date,
): Promise<HeldOrder> {
  const taxRateBps = await readTaxRateBps(tdb, listing.currency);
  const askMinor = Number(listing.ask_price_minor);
  let orderId: number | null = null;
  let code = '';
  for (let i = 0; i < 5; i++) {
    code = generateOrderCode();
    const res = await queryRows<{ id: number }>(
      tdb,
      sql`
        INSERT INTO orders (
          code, user_id, race_day_id, status, currency, total_minor, add_ons_minor,
          tax_rate_bps, locale, expires_at, extensions, resale_listing_id, is_demo, created_at
        ) VALUES (
          ${code}, ${input.buyerId}, ${Number(listing.race_day_id)}, 'pending'::order_status,
          ${listing.currency}::currency, ${askMinor}, 0, ${taxRateBps}, ${input.locale}::locale,
          ${expiresAt.toISOString()}::timestamptz, 0, ${Number(listing.id)}, ${buyerIsDemo}, ${now.toISOString()}::timestamptz
        ) ON CONFLICT (code) DO NOTHING RETURNING id
      `,
    );
    if (res[0]) { orderId = Number(res[0].id); break; }
  }
  if (orderId === null) throw new Error('Failed to generate unique resale order code');
  await tdb.execute(sql`
    INSERT INTO order_items (order_id, race_day_id, seat_id, stand_id, price_minor, currency)
    VALUES (${orderId}, ${Number(listing.race_day_id)}, ${Number(listing.seat_id)}, ${Number(listing.stand_id)}, ${askMinor}, ${listing.currency}::currency)
  `);
  // Direct UPDATE keeps status='held' consistent with held_by_order_id/hold_expires_at CHECK.
  await tdb.execute(sql`
    UPDATE resale_listings
    SET status = 'held'::resale_listing_status, held_by_order_id = ${orderId}, hold_expires_at = ${expiresAt.toISOString()}::timestamptz
    WHERE id = ${Number(listing.id)}
  `);
  return {
    orderId, code, expiresAt, totalMinor: askMinor, currency: listing.currency, resaleListingId: Number(listing.id),
    items: [{ raceDayId: Number(listing.race_day_id), seatId: Number(listing.seat_id), standCode: seat.standCode, row: seat.row, number: seat.number, priceMinor: askMinor }],
  };
}
