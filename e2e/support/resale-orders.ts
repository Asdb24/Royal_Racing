import crypto from 'node:crypto';
import type { Db } from '../../src/db/client';
import { holdSeats } from '../../src/modules/booking';
import { settlePayment } from '../../src/modules/payments';
import { createResaleListing, holdResaleListing } from '../../src/modules/resale';
import type { openPayDb } from '../checkout-support';

type PayDb = Awaited<ReturnType<typeof openPayDb>>;

export interface DayInfo {
  raceDayId: number;
  venueId: number;
  standId: number;
  seatIds: number[];
  currency: 'USD' | 'JPY';
  priceMinor: number;
}

export async function buyPaidOrder(
  pool: PayDb['pool'],
  db: Db,
  userId: string,
  day: DayInfo,
  seatIds: number[],
): Promise<{ orderId: number; orderCode: string; ticketCodes: string[]; priceMinor: number; currency: 'USD' | 'JPY' }> {
  const held = await holdSeats(db, { userId, raceDayId: day.raceDayId, seatIds, locale: 'en' });
  if (!held.ok) throw new Error(`holdSeats failed: ${held.error}`);
  const gatewayRef = `sim_e2e_${crypto.randomBytes(6).toString('hex')}`;
  await pool.query(
    `INSERT INTO payments (order_id, gateway, gateway_ref, amount_minor, currency, status)
     VALUES ($1, 'simulator', $2, $3, $4::currency, 'open')`,
    [held.value.orderId, gatewayRef, held.value.totalMinor, held.value.currency],
  );
  await settlePayment(db, {
    gateway: 'simulator',
    eventId: `evt_${gatewayRef}`,
    gatewayRef,
    type: 'succeeded',
    amountMinor: held.value.totalMinor,
    currency: held.value.currency,
    chargeRef: `ch_${gatewayRef}`,
    paidAt: new Date(),
  });
  const tRows = await pool.query<{ code: string }>(
    'SELECT code FROM tickets WHERE order_id = $1 ORDER BY id ASC',
    [held.value.orderId],
  );
  return {
    orderId: held.value.orderId,
    orderCode: held.value.code,
    ticketCodes: tRows.rows.map((r) => r.code),
    priceMinor: day.priceMinor,
    currency: day.currency,
  };
}

export async function seedSellerListing(
  db: Db,
  sellerId: string,
  ticketCode: string,
  askPriceMinor: number,
): Promise<number> {
  const res = await createResaleListing(db, { actorId: sellerId, ticketCode, askPriceMinor });
  if (!res.ok) throw new Error(`createResaleListing failed: ${res.error}`);
  return res.value.id;
}

export async function seedHeldListing(
  pool: PayDb['pool'],
  db: Db,
  sellerId: string,
  buyerId: string,
  ticketCode: string,
  askPriceMinor: number,
): Promise<{ listingId: number; buyerOrderCode: string }> {
  const listingId = await seedSellerListing(db, sellerId, ticketCode, askPriceMinor);
  const holdRes = await holdResaleListing(db, { buyerId, listingId, locale: 'en' });
  if (!holdRes.ok) throw new Error(`holdResaleListing failed: ${holdRes.error}`);
  await pool.query('UPDATE orders SET status = $2 WHERE id = $1', [holdRes.value.order.orderId, 'pending']);
  return { listingId, buyerOrderCode: holdRes.value.order.code };
}

export async function seedSoldListing(
  pool: PayDb['pool'],
  db: Db,
  sellerId: string,
  buyerId: string,
  ticketCode: string,
  askPriceMinor: number,
): Promise<{ listingId: number; buyerOrderCode: string }> {
  const { listingId, buyerOrderCode } = await seedHeldListing(pool, db, sellerId, buyerId, ticketCode, askPriceMinor);
  const orderRow = await pool.query<{ id: number; total_minor: number; currency: 'USD' | 'JPY' }>(
    'SELECT id, total_minor, currency FROM orders WHERE code = $1',
    [buyerOrderCode],
  );
  const bo = orderRow.rows[0]!;
  const gatewayRef = `sim_sold_${crypto.randomBytes(6).toString('hex')}`;
  await pool.query(
    `INSERT INTO payments (order_id, gateway, gateway_ref, amount_minor, currency, status)
     VALUES ($1, 'simulator', $2, $3, $4::currency, 'open')`,
    [bo.id, gatewayRef, bo.total_minor, bo.currency],
  );
  await settlePayment(db, {
    gateway: 'simulator',
    eventId: `evt_${gatewayRef}`,
    gatewayRef,
    type: 'succeeded',
    amountMinor: Number(bo.total_minor),
    currency: bo.currency,
    chargeRef: `ch_${gatewayRef}`,
    paidAt: new Date(),
  });
  return { listingId, buyerOrderCode };
}
