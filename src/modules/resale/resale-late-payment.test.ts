import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orders, outbox, payments, resaleListings, tickets } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { adminRefundOrder } from '@/modules/admin';
import { expirePendingOrderEarly } from '@/modules/outbox';
import { createSimulatorGateway, refundOrder, settlePayment, startCheckout } from '@/modules/payments';
import { createResaleListing, holdResaleListing } from './index';
import { buyReservedTicket, RESALE_TEST_SECRET, RESALE_TEST_SITE, seedResaleWorld, type ResaleTestWorld } from './resale-test-fixtures';

let db: Db;
let fx: ResaleTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedResaleWorld(db);
});

async function buyerAtPayment() {
  const sold = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
  const listed = await createResaleListing(db, { actorId: fx.seller, ticketCode: sold.ticketCodes[0]!, askPriceMinor: 8_000 });
  if (!listed.ok) throw new Error(listed.error);
  const held = await holdResaleListing(db, { buyerId: fx.buyer, listingId: listed.value.id, locale: 'en' });
  if (!held.ok) throw new Error(JSON.stringify(held.error));
  const { orderId, code } = held.value.order;
  const simulator = createSimulatorGateway({ secret: RESALE_TEST_SECRET, siteUrl: RESALE_TEST_SITE });
  const started = await startCheckout(db, { simulator }, {
    userId: fx.buyer, orderCode: code, gateway: 'simulator', locale: 'en', returnUrl: `${RESALE_TEST_SITE}/orders/${code}`,
  });
  if (!started.ok) throw new Error(started.error);
  const [payment] = await db.select().from(payments).where(eq(payments.orderId, orderId));
  return { sold, listingId: listed.value.id, orderId, payment: payment! };
}

type AtPayment = Awaited<ReturnType<typeof buyerAtPayment>>;

const pay = (at: AtPayment) =>
  settlePayment(db, {
    gateway: 'simulator', eventId: `evt-late-${at.payment.id}`, gatewayRef: at.payment.gatewayRef, type: 'succeeded',
    chargeRef: `chg-late-${at.payment.id}`, amountMinor: at.payment.amountMinor, currency: at.payment.currency, paidAt: new Date(),
  });
const listingOf = async (id: number) => (await db.select().from(resaleListings).where(eq(resaleListings.id, id)))[0]!;
const orderOf = async (id: number) => (await db.select().from(orders).where(eq(orders.id, id)))[0]!;

const realAdmin = () => ({
  id: fx.admin, name: 'Real Admin', email: 'admin@example.com', emailVerified: true, role: 'admin' as const, locale: 'en' as const, isDemo: false,
});

async function holdListed(sellerId: string, ticketCode: string, buyerId: string) {
  const listed = await createResaleListing(db, { actorId: sellerId, ticketCode, askPriceMinor: 8_000 });
  if (!listed.ok) throw new Error(listed.error);
  const held = await holdResaleListing(db, { buyerId, listingId: listed.value.id, locale: 'en' });
  if (!held.ok) throw new Error(JSON.stringify(held.error));
  return held.value.order.orderId;
}

async function letHoldRunOut(at: AtPayment) {
  await db.execute(sql`UPDATE orders SET expires_at = clock_timestamp() - interval '1 second' WHERE id = ${at.orderId}`);
  await db.execute(sql`UPDATE resale_listings SET hold_expires_at = clock_timestamp() - interval '1 second' WHERE id = ${at.listingId}`);
}

describe('paying late for a resale ticket', () => {
  it('still gives the buyer the ticket when the sweep has not run yet', async () => {
    const at = await buyerAtPayment();
    await letHoldRunOut(at);
    expect(await pay(at)).toBe('PAID_LATE');
    expect(await listingOf(at.listingId)).toMatchObject({ status: 'sold', soldToOrderId: at.orderId });
    expect(await db.select().from(tickets).where(eq(tickets.orderId, at.orderId))).toMatchObject([{ holderId: fx.buyer, status: 'valid' }]);
  });

  it('refunds the late buyer when someone else holds the ticket by then', async () => {
    const at = await buyerAtPayment();
    expect(await expirePendingOrderEarly(db, at.orderId, fx.buyer)).toBe(true);
    expect((await holdResaleListing(db, { buyerId: fx.buyer2, listingId: at.listingId, locale: 'en' })).ok).toBe(true);
    expect(await pay(at)).toBe('REFUNDED');
    expect((await listingOf(at.listingId)).heldByOrderId).not.toBe(at.orderId);
  });

  it('refunds the late buyer who has since filled the daily limit', async () => {
    const at = await buyerAtPayment();
    await letHoldRunOut(at);
    await buyReservedTicket(db, { userId: fx.buyer, raceDayId: fx.raceDayId, seatIds: fx.finishSeats.slice(1, 7) });
    expect(await pay(at)).toBe('REFUNDED');
    expect(await db.select().from(tickets).where(eq(tickets.orderId, at.orderId))).toEqual([]);
  });

  it('puts the ticket back on the market when the order is ended early, and only for its owner', async () => {
    const at = await buyerAtPayment();
    expect(await expirePendingOrderEarly(db, at.orderId, fx.stranger)).toBe(false);
    expect((await orderOf(at.orderId)).status).toBe('pending');
    expect(await expirePendingOrderEarly(db, at.orderId, fx.buyer)).toBe(true);
    const ended = await orderOf(at.orderId);
    expect(ended.status).toBe('expired');
    expect(ended.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    expect(await listingOf(at.listingId)).toMatchObject({ status: 'listed', heldByOrderId: null });
    expect(await pay(at)).toBe('PAID_LATE');
  });
});

describe('ending an unpaid order early', () => {
  it('changes nothing at all when the database fails half way', async () => {
    const at = await buyerAtPayment();
    const before = await orderOf(at.orderId);
    const broken = new Proxy(db, {
      get: (target, key) => (key === 'transaction' ? () => Promise.reject(new Error('connection lost')) : Reflect.get(target, key)),
    });
    await expect(expirePendingOrderEarly(broken, at.orderId, fx.buyer)).rejects.toThrow('connection lost');
    expect(await orderOf(at.orderId)).toEqual(before);
  });

  it('leaves a paid order as it was', async () => {
    const at = await buyerAtPayment();
    expect(await pay(at)).toBe('PAID');
    const before = await orderOf(at.orderId);
    expect(await expirePendingOrderEarly(db, at.orderId, fx.buyer)).toBe(false);
    expect(await orderOf(at.orderId)).toEqual(before);
  });
});

describe('refunding the seller while a buyer is paying', () => {
  it('closes the buyer order and its payment page', async () => {
    const at = await buyerAtPayment();
    expect((await adminRefundOrder(db, realAdmin(), { orderId: at.sold.orderId, expectedAmountMinor: at.sold.totalMinor, note: 'Goodwill' })).ok).toBe(true);
    expect((await orderOf(at.orderId)).status).toBe('cancelled');
    expect((await db.select().from(payments).where(eq(payments.id, at.payment.id)))[0]!.status).toBe('expired');
    expect(await db.select().from(outbox).where(eq(outbox.dedupeKey, `expire_payment:${at.payment.id}`))).toHaveLength(1);
    expect((await listingOf(at.listingId)).status).toBe('cancelled_by_system');
  });

  it('closes every buyer of that sale and nobody else', async () => {
    const sale = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: fx.finishSeats.slice(0, 2) });
    const other = await buyReservedTicket(db, { userId: fx.stranger, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[2]!] });
    const first = await holdListed(fx.seller, sale.ticketCodes[0]!, fx.buyer);
    const second = await holdListed(fx.seller, sale.ticketCodes[1]!, fx.buyer2);
    const elsewhere = await holdListed(fx.stranger, other.ticketCodes[0]!, fx.seller);
    expect((await refundOrder(db, realAdmin(), { orderId: sale.orderId, note: 'Goodwill' })).ok).toBe(true);
    expect((await orderOf(first)).status).toBe('cancelled');
    expect((await orderOf(second)).status).toBe('cancelled');
    expect((await orderOf(elsewhere)).status).toBe('pending');
  });
});
