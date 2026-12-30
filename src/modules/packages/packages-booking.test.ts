import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { invoices, orders, refunds, seatClaims, tickets } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { holdPackageSeats, holdSeats } from '@/modules/booking';
import { cancelRaceDay, settlePayment } from '@/modules/payments';
import { cancelPackageOrder, cancelTicket, createTransfer, quotePackageOrderCancel } from '@/modules/tickets';
import { changePackageStatus } from './index';
import { createOnSalePackage, dbNow, insertOpenPayment, seedPackageWorld, type PackageTestWorld } from './package-test-fixtures';

let db: Db;
let fx: PackageTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedPackageWorld(db);
});

async function testAtomicHoldAndLimits() {
  const pkgId = await createOnSalePackage(db, fx.admin, fx, { discountBps: 1_500 });
  expect((await holdSeats(db, { userId: fx.users[1]!, raceDayId: fx.dayIds[1], seatIds: [fx.finishSeats[0]!], locale: 'en' })).ok).toBe(true);
  expect(await holdPackageSeats(db, { userId: fx.users[0]!, packageId: pkgId, seatIds: [fx.finishSeats[0]!], locale: 'en' })).toMatchObject({ ok: false, error: { code: 'SEATS_TAKEN' } });
  expect(await db.select().from(seatClaims).where(eq(seatClaims.raceDayId, fx.dayIds[0]))).toHaveLength(0);
  expect(await holdPackageSeats(db, { userId: fx.users[0]!, packageId: pkgId, seatIds: [fx.companionSeatId], locale: 'en' })).toEqual({ ok: false, error: { code: 'COMPANION_NEEDS_WHEELCHAIR' } });
  const ok = await holdPackageSeats(db, { userId: fx.users[0]!, packageId: pkgId, seatIds: [fx.finishSeats[1]!], locale: 'en' });
  expect(ok.ok).toBe(true);
  if (!ok.ok) return;
  expect(ok.value.totalMinor).toBe(18_700);
  expect(ok.value.items.map((i) => i.priceMinor).sort((a, b) => a - b)).toEqual([8_500, 10_200]);
  const [ordRow] = await db.select({ taxRateBps: orders.taxRateBps }).from(orders).where(eq(orders.id, ok.value.orderId));
  expect(ordRow?.taxRateBps).toBe(1_000);
  await insertOpenPayment(db, ok.value.orderId, 'sim-limit-paid', ok.value.totalMinor);
  expect(await settlePayment(db, { gateway: 'simulator', eventId: 'ev-limit-paid', gatewayRef: 'sim-limit-paid', type: 'succeeded', amountMinor: ok.value.totalMinor, currency: 'JPY', chargeRef: 'ch-limit-paid', paidAt: await dbNow(db) })).toBe('PAID');
  await db.execute(sql`UPDATE settings SET value = '2'::jsonb WHERE key = 'tickets_per_day'`);
  expect(await holdPackageSeats(db, { userId: fx.users[0]!, packageId: pkgId, seatIds: [fx.finishSeats[2]!, fx.finishSeats[3]!], locale: 'en' })).toMatchObject({ ok: false, error: { code: 'LIMIT_EXCEEDED' } });
}

async function testSettleBlocksAndWholeCancel() {
  const pkgId = await createOnSalePackage(db, fx.admin, fx, { discountBps: 1_500 });
  const hold = await holdPackageSeats(db, { userId: fx.users[0]!, packageId: pkgId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  if (!hold.ok) throw new Error('hold failed');
  await insertOpenPayment(db, hold.value.orderId, 'sim-pkg-1', hold.value.totalMinor);
  expect(await settlePayment(db, { gateway: 'simulator', eventId: 'ev-pkg-1', gatewayRef: 'sim-pkg-1', type: 'succeeded', amountMinor: hold.value.totalMinor, currency: 'JPY', chargeRef: 'ch-pkg-1', paidAt: await dbNow(db) })).toBe('PAID');
  const issuedTickets = await db.select().from(tickets).where(eq(tickets.orderId, hold.value.orderId));
  expect(issuedTickets).toHaveLength(2);
  expect(new Set(issuedTickets.map((t) => t.raceDayId)).size).toBe(2);
  expect((await db.select().from(invoices).where(eq(invoices.orderId, hold.value.orderId)))[0]?.totalMinor).toBe(18_700);
  expect(await cancelTicket(db, { userId: fx.users[0]!, ticketCode: issuedTickets[0]!.code, expectedAmountMinor: 8_500 })).toEqual({ ok: false, error: 'BUNDLE_MUST_CANCEL_WHOLE' });
  expect(await createTransfer(db, { actorId: fx.users[0]!, ticketCode: issuedTickets[0]!.code, toEmail: 'u2@example.com', ticketSecret: 'xfer-secret-0123456789abcdef012345' })).toEqual({ ok: false, error: 'BUNDLE_TICKET_NOT_TRANSFERABLE' });
  const quote = await quotePackageOrderCancel(db, { userId: fx.users[0]!, orderCode: hold.value.code });
  expect(quote.ok && quote.value.refundMinor === 18_700).toBe(true);
  if (!quote.ok) return;
  expect(await cancelPackageOrder(db, { userId: fx.users[0]!, orderCode: hold.value.code, expectedAmountMinor: quote.value.refundMinor })).toEqual({ ok: true, value: { refundMinor: 18_700, cancelledTicketCount: 2 } });
  expect((await db.select().from(orders).where(eq(orders.id, hold.value.orderId)))[0]?.status).toBe('refunded');
}

async function testLatePaymentCancelledPackage() {
  const pkgId = await createOnSalePackage(db, fx.admin, fx, { discountBps: 1_000 });
  const hold = await holdPackageSeats(db, { userId: fx.users[0]!, packageId: pkgId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  if (!hold.ok) throw new Error('hold failed');
  await insertOpenPayment(db, hold.value.orderId, 'sim-pkg-late', hold.value.totalMinor);
  await changePackageStatus(db, fx.admin, { packageId: pkgId, from: 'on_sale', to: 'cancelled', expectedVersion: 3 });
  await db.execute(sql`UPDATE orders SET status = 'expired' WHERE id = ${hold.value.orderId}`);
  await db.execute(sql`DELETE FROM seat_claims WHERE order_id = ${hold.value.orderId}`);
  expect(await settlePayment(db, { gateway: 'simulator', eventId: 'ev-pkg-late', gatewayRef: 'sim-pkg-late', type: 'succeeded', amountMinor: hold.value.totalMinor, currency: 'JPY', chargeRef: 'ch-pkg-late', paidAt: await dbNow(db) })).toBe('REFUNDED');
  const refRows = await db.select().from(refunds).where(eq(refunds.orderId, hold.value.orderId));
  expect(refRows).toHaveLength(1);
  expect(refRows[0]!.amountMinor).toBe(hold.value.totalMinor);
}

async function testLateReclaimOkAndTaken() {
  const pkgId = await createOnSalePackage(db, fx.admin, fx, { slug: 'reclaim-pkg', discountBps: 1_000 });
  const holdFree = await holdPackageSeats(db, { userId: fx.users[0]!, packageId: pkgId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  if (!holdFree.ok) throw new Error('holdFree failed');
  await insertOpenPayment(db, holdFree.value.orderId, 'sim-pkg-reclaim-ok', holdFree.value.totalMinor);
  await db.execute(sql`UPDATE orders SET status = 'expired' WHERE id = ${holdFree.value.orderId}`);
  await db.execute(sql`DELETE FROM seat_claims WHERE order_id = ${holdFree.value.orderId}`);
  expect(await settlePayment(db, { gateway: 'simulator', eventId: 'ev-pkg-reclaim-ok', gatewayRef: 'sim-pkg-reclaim-ok', type: 'succeeded', amountMinor: holdFree.value.totalMinor, currency: 'JPY', chargeRef: 'ch-pkg-reclaim-ok', paidAt: await dbNow(db) })).toBe('PAID_LATE');
  expect(await db.select().from(tickets).where(eq(tickets.orderId, holdFree.value.orderId))).toHaveLength(2);

  const holdTaken = await holdPackageSeats(db, { userId: fx.users[1]!, packageId: pkgId, seatIds: [fx.finishSeats[1]!], locale: 'en' });
  if (!holdTaken.ok) throw new Error('holdTaken failed');
  await insertOpenPayment(db, holdTaken.value.orderId, 'sim-pkg-reclaim-no', holdTaken.value.totalMinor);
  await db.execute(sql`UPDATE orders SET status = 'expired' WHERE id = ${holdTaken.value.orderId}`);
  await db.execute(sql`DELETE FROM seat_claims WHERE order_id = ${holdTaken.value.orderId}`);
  expect((await holdSeats(db, { userId: fx.users[2]!, raceDayId: fx.dayIds[1], seatIds: [fx.finishSeats[1]!], locale: 'en' })).ok).toBe(true);
  expect(await settlePayment(db, { gateway: 'simulator', eventId: 'ev-pkg-reclaim-no', gatewayRef: 'sim-pkg-reclaim-no', type: 'succeeded', amountMinor: holdTaken.value.totalMinor, currency: 'JPY', chargeRef: 'ch-pkg-reclaim-no', paidAt: await dbNow(db) })).toBe('REFUNDED');
}

async function testPartialDayCancelThenCancelRemainder() {
  const pkgId = await createOnSalePackage(db, fx.admin, fx, { discountBps: 1_500 });
  const hold = await holdPackageSeats(db, { userId: fx.users[0]!, packageId: pkgId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  if (!hold.ok) throw new Error('hold failed');
  await insertOpenPayment(db, hold.value.orderId, 'sim-pkg-part', hold.value.totalMinor);
  await settlePayment(db, { gateway: 'simulator', eventId: 'ev-pkg-part', gatewayRef: 'sim-pkg-part', type: 'succeeded', amountMinor: hold.value.totalMinor, currency: 'JPY', chargeRef: 'ch-pkg-part', paidAt: await dbNow(db) });
  const dayCancel = await cancelRaceDay(db, fx.admin, { raceDayId: fx.dayIds[0], note: 'Storm' });
  expect(dayCancel.ok && dayCancel.value.refundedOrders === 1).toBe(true);
  expect((await db.select().from(orders).where(eq(orders.id, hold.value.orderId)))[0]?.status).toBe('partially_refunded');
  const quote = await quotePackageOrderCancel(db, { userId: fx.users[0]!, orderCode: hold.value.code });
  expect(quote.ok && quote.value.basisRaceDayId === fx.dayIds[1] && quote.value.refundMinor === 10_200).toBe(true);
  expect(await cancelPackageOrder(db, { userId: fx.users[0]!, orderCode: hold.value.code, expectedAmountMinor: 10_200 })).toEqual({ ok: true, value: { refundMinor: 10_200, cancelledTicketCount: 1 } });
  const allRefunds = await db.select().from(refunds).where(eq(refunds.orderId, hold.value.orderId));
  expect(allRefunds.reduce((sum, r) => sum + r.amountMinor, 0)).toBe(18_700);
}

describe('package holds, settlement, and cancellations', () => {
  it('atomically holds seats across all days and rolls back on day-2 conflict', testAtomicHoldAndLimits);
  it('settles bundle payment into multi-day tickets and invoice, then blocks single cancel & transfer', testSettleBlocksAndWholeCancel);
  it('refunds late payment when package was cancelled', testLatePaymentCancelledPackage);
  it('reclaims a late bundle payment when all days are still free, and refunds when one day is taken', testLateReclaimOkAndTaken);
  it('cancels one day of a paid bundle then lets customer cancel the remainder using earliest remaining day', testPartialDayCancelThenCancelRemainder);
});
