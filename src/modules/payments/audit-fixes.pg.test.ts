import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { addOns, invoices, orders, payments, raceDayAddOns, raceDays, refunds, tickets } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { holdSeats } from '@/modules/booking';
import { dbNow, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { findCancelledRaceDaysNeedingRefund, sanitizeErrorMessage } from '@/modules/outbox';
import { cancelTicket } from '@/modules/tickets';
import { startCheckout } from './checkout';
import { applyRefundWebhookEvent, cancelRaceDay, dispatchRefundToGateway, refundOrder, retryFailedRefund } from './refunds';
import { settlePayment } from './settle';
import { makeSucceededEvent, resetPhase4State, seedAdminActor } from './settle-test-fixtures';
import { createSimulatorGateway } from './simulator';

const SIM_SECRET = 'audit-fix-sim-secret-0123456789abcd';
const sim = createSimulatorGateway({ secret: SIM_SECRET, siteUrl: 'http://localhost:3000' });
let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;

beforeAll(async () => { pgDb = await createPgTestDb(); db = pgDb.db; });
beforeEach(async () => {
  await resetPhase4State(db);
  fx = await seedBookingFixture(db, 10);
  const now = await dbNow(db);
  await db.update(raceDays).set({ firstRaceAt: new Date(now.getTime() + 10 * 86_400_000) }).where(eq(raceDays.id, fx.raceDayId));
});
afterAll(async () => { await pgDb.drop(); });

describe('audit fixes: payment selection and partial refund invariants', () => {
  it('cancelTicket targets the settling payment P2 when earlier P1 was a mismatched/duplicate payment', async () => {
    const h = await holdSeats(db, { userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
    if (!h.ok) throw new Error('hold failed');
    const [p0] = await db.insert(payments).values({ orderId: h.value.orderId, gateway: 'simulator', gatewayRef: 'p0_dup', amountMinor: 30000, currency: 'JPY', status: 'expired' }).returning();
    const [p1] = await db.insert(payments).values({ orderId: h.value.orderId, gateway: 'simulator', gatewayRef: 'p1_old', amountMinor: 30000, currency: 'JPY', status: 'expired' }).returning();
    const [p2] = await db.insert(payments).values({ orderId: h.value.orderId, gateway: 'simulator', gatewayRef: 'p2_real', amountMinor: 30000, currency: 'JPY', status: 'open' }).returning();

    expect(await settlePayment(db, makeSucceededEvent({ eventId: 'e_p2', gatewayRef: p2!.gatewayRef, amountMinor: 30000 }))).toBe('PAID');
    expect(await settlePayment(db, makeSucceededEvent({ eventId: 'e_p0_dup', gatewayRef: p0!.gatewayRef, amountMinor: 30000 }))).toBe('REFUNDED');
    expect(await settlePayment(db, makeSucceededEvent({ eventId: 'e_p1_mm', gatewayRef: p1!.gatewayRef, amountMinor: 15000 }))).toBe('REFUNDED');

    const [t] = await db.select().from(tickets);
    const res = await cancelTicket(db, { userId: fx.userIds[0]!, ticketCode: t!.code, expectedAmountMinor: 30000 });
    expect(res).toEqual({ ok: true, value: { refundMinor: 30000 } });

    const allRefs = await db.select().from(refunds);
    expect(allRefs.find((r) => r.key === `dup_pay:${p0!.id}`)?.paymentId).toBe(p0!.id);
    expect(allRefs.find((r) => r.reason === 'amount_mismatch')?.paymentId).toBe(p1!.id);
    expect(allRefs.find((r) => r.reason === 'customer')?.paymentId).toBe(p2!.id);
  });

  it('refundOrder sets partially_refunded when a used ticket remains on the order', async () => {
    const h = await holdSeats(db, { userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!, fx.finishSeats[1]!], locale: 'en' });
    if (!h.ok) throw new Error('hold failed');
    await db.insert(payments).values({ orderId: h.value.orderId, gateway: 'simulator', gatewayRef: 'p_used', amountMinor: 60000, currency: 'JPY', status: 'open' });
    await settlePayment(db, makeSucceededEvent({ eventId: 'e_used', gatewayRef: 'p_used', amountMinor: 60000 }));
    const trows = await db.select().from(tickets);
    await db.update(tickets).set({ status: 'used' }).where(eq(tickets.id, trows[0]!.id));

    const admin = await seedAdminActor(db);
    expect(await refundOrder(db, admin, { orderId: h.value.orderId, note: 'Cancel unused' })).toMatchObject({ ok: true, value: { refundMinor: 30000 } });
    expect((await db.select().from(orders).where(eq(orders.id, h.value.orderId)))[0]?.status).toBe('partially_refunded');
  });

  it('invoices trigger blocks DELETE as well as UPDATE', async () => {
    const h = await holdSeats(db, { userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
    if (!h.ok) throw new Error('hold failed');
    await db.insert(payments).values({ orderId: h.value.orderId, gateway: 'simulator', gatewayRef: 'p_inv', amountMinor: 30000, currency: 'JPY', status: 'open' });
    await settlePayment(db, makeSucceededEvent({ eventId: 'e_inv', gatewayRef: 'p_inv', amountMinor: 30000 }));
    const [inv] = await db.select().from(invoices);
    await expect(db.execute(sql`DELETE FROM invoices WHERE id = ${inv!.id}`)).rejects.toThrow();
  });
});

describe('audit fixes: refund webhook guards, stale jobs, and webhook status codes', () => {
  it('blocks refund.failed regression after succeeded, cross-gateway updates, and stale attempt overwrites', async () => {
    const h = await holdSeats(db, { userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
    if (!h.ok) throw new Error('hold failed');
    await db.insert(payments).values({ orderId: h.value.orderId, gateway: 'simulator', gatewayRef: 'p_reg', amountMinor: 30000, currency: 'JPY', status: 'open' });
    await settlePayment(db, makeSucceededEvent({ eventId: 'e_reg', gatewayRef: 'p_reg', amountMinor: 30000 }));
    const admin = await seedAdminActor(db);
    const r = await refundOrder(db, admin, { orderId: h.value.orderId, note: 'test' });
    if (!r.ok || !r.value.refundId) throw new Error('refund failed');
    const refundId = r.value.refundId;

    const gw = createSimulatorGateway({ secret: SIM_SECRET, siteUrl: 'http://localhost:3000', onRefund: async () => ({ ref: 'shared_re_1', status: 'sent' }) });
    expect(await dispatchRefundToGateway(db, { simulator: gw }, { refundId, attempt: 1 })).toBe('sent');
    expect(await applyRefundWebhookEvent(db, { gateway: 'stripe', eventId: 'x_gw', gatewayRef: 'shared_re_1', status: 'failed' })).toBe('UNKNOWN');
    expect(await applyRefundWebhookEvent(db, { gateway: 'simulator', eventId: 'ok_1', gatewayRef: 'shared_re_1', status: 'succeeded' })).toBe('UPDATED');
    expect(await applyRefundWebhookEvent(db, { gateway: 'simulator', eventId: 'late_fail', gatewayRef: 'shared_re_1', status: 'failed' })).toBe('UPDATED');
    expect((await db.select().from(refunds).where(eq(refunds.id, refundId)))[0]?.status).toBe('failed');
    // M-3: failed -> succeeded on the same ref now reconciles cleanly to succeeded.
    expect(await applyRefundWebhookEvent(db, { gateway: 'simulator', eventId: 'late_ok', gatewayRef: 'shared_re_1', status: 'succeeded' })).toBe('UPDATED');
    expect((await db.select().from(refunds).where(eq(refunds.id, refundId)))[0]?.status).toBe('succeeded');

    // Stale attempt test
    await db.update(refunds).set({ status: 'failed', attempt: 1, gatewayRef: null }).where(eq(refunds.id, refundId));
    const lookupGw = createSimulatorGateway({ secret: SIM_SECRET, siteUrl: 'http://localhost:3000', onFindRefundByKey: async () => null });
    const retry = await retryFailedRefund(db, admin, refundId, { simulator: lookupGw });
    expect(retry.ok).toBe(true);
    expect(await dispatchRefundToGateway(db, { simulator: gw }, { refundId, attempt: 1 })).toBe('skipped');
    expect((await db.select().from(refunds).where(eq(refunds.id, refundId)))[0]?.attempt).toBe(2);
  });

  it('blocks duplicate add-on entries exceeding 10, redacts URL creds, and detects add-on-only cancelled days', async () => {
    const [ao] = await db.insert(addOns).values({ kind: 'parking', nameEn: 'P', nameJa: 'P', nameVi: 'P' }).returning();
    const [rdao] = await db.insert(raceDayAddOns).values({ raceDayId: fx.raceDayId, addOnId: ao!.id, priceMinor: 1000, currency: 'JPY', capacity: 50 }).returning();
    const h = await holdSeats(db, { userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
    if (!h.ok) throw new Error('hold failed');
    const badAddOns = await startCheckout(db, { simulator: sim }, {
      userId: fx.userIds[0]!, orderCode: h.value.code, gateway: 'simulator', locale: 'en',
      returnUrl: `http://localhost:3000/orders/${h.value.code}`,
      addOns: [{ raceDayAddOnId: rdao!.id, quantity: 6 }, { raceDayAddOnId: rdao!.id, quantity: 6 }],
    });
    expect(badAddOns).toEqual({ ok: false, error: 'ADD_ON_SOLD_OUT' });

    const sanitized = sanitizeErrorMessage(new Error('connect failed postgres://royal:supersecret@db:5432/royal smtp://user:mailpass@smtp.host:587'));
    expect(sanitized).not.toContain('supersecret');
    expect(sanitized).not.toContain('mailpass');

    // Add-on-only cancelled race day detection
    const okCo = await startCheckout(db, { simulator: sim }, {
      userId: fx.userIds[0]!, orderCode: h.value.code, gateway: 'simulator', locale: 'en',
      returnUrl: `http://localhost:3000/orders/${h.value.code}`,
      addOns: [{ raceDayAddOnId: rdao!.id, quantity: 1 }],
    });
    expect(okCo.ok).toBe(true);
    await settlePayment(db, makeSucceededEvent({ eventId: 'e_ao_only', gatewayRef: `sim_1_${h.value.code}`, amountMinor: 31000 }));
    await db.update(tickets).set({ status: 'used' }).where(eq(tickets.orderId, h.value.orderId));
    await db.update(raceDays).set({ status: 'cancelled' }).where(eq(raceDays.id, fx.raceDayId));
    expect(await findCancelledRaceDaysNeedingRefund(db)).toEqual([fx.raceDayId]);
  });
});

describe('audit fixes round 2: superseded mismatch, int4 bound, and race day isolation', () => {
  it('keeps active order pending when superseded P1 gets amount_mismatch while P2 is open', async () => {
    const h = await holdSeats(db, { userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
    if (!h.ok) throw new Error('hold failed');
    await db.insert(payments).values({ orderId: h.value.orderId, gateway: 'simulator', gatewayRef: 'p1_superseded', amountMinor: 30000, currency: 'JPY', status: 'expired' });
    await db.insert(payments).values({ orderId: h.value.orderId, gateway: 'simulator', gatewayRef: 'p2_active', amountMinor: 30000, currency: 'JPY', status: 'open' });

    expect(await settlePayment(db, makeSucceededEvent({ eventId: 'e_p1_late_mm', gatewayRef: 'p1_superseded', amountMinor: 25000 }))).toBe('REFUNDED');
    expect((await db.select().from(orders).where(eq(orders.id, h.value.orderId)))[0]?.status).toBe('pending');
    expect(await settlePayment(db, makeSucceededEvent({ eventId: 'e_p2_ok', gatewayRef: 'p2_active', amountMinor: 30000 }))).toBe('PAID');
    expect((await db.select().from(orders).where(eq(orders.id, h.value.orderId)))[0]?.status).toBe('paid');
  });

  it('rejects out-of-range raceDayAddOnId without PG error and isolates poisoned order in cancelRaceDay', async () => {
    const h1 = await holdSeats(db, { userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
    const h2 = await holdSeats(db, { userId: fx.userIds[1]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[1]!], locale: 'en' });
    if (!h1.ok || !h2.ok) throw new Error('hold failed');

    const badInt = await startCheckout(db, { simulator: sim }, {
      userId: fx.userIds[0]!, orderCode: h1.value.code, gateway: 'simulator', locale: 'en',
      returnUrl: `http://localhost:3000/orders/${h1.value.code}`,
      addOns: [{ raceDayAddOnId: 3_000_000_000, quantity: 1 }],
    });
    expect(badInt).toEqual({ ok: false, error: 'ADD_ON_SOLD_OUT' });

    await db.insert(payments).values({ orderId: h1.value.orderId, gateway: 'simulator', gatewayRef: 'p_poison', amountMinor: 30000, currency: 'JPY', status: 'open' });
    await db.insert(payments).values({ orderId: h2.value.orderId, gateway: 'simulator', gatewayRef: 'p_good', amountMinor: 30000, currency: 'JPY', status: 'open' });
    await settlePayment(db, makeSucceededEvent({ eventId: 'e_poison', gatewayRef: 'p_poison', amountMinor: 30000 }));
    await settlePayment(db, makeSucceededEvent({ eventId: 'e_good', gatewayRef: 'p_good', amountMinor: 30000 }));
    const [pPoison] = await db.select().from(payments).where(eq(payments.gatewayRef, 'p_poison'));
    // Force Refund invariant violation on order 1 only
    await db.insert(refunds).values({
      paymentId: pPoison!.id, orderId: h1.value.orderId, amountMinor: 40000, reason: 'admin', key: 'poison_ref_1', status: 'succeeded', succeededAt: new Date(),
    });

    const admin = await seedAdminActor(db);
    const cancelRes = await cancelRaceDay(db, admin, { raceDayId: fx.raceDayId, note: 'weather' });
    expect(cancelRes).toEqual({ ok: true, value: {
        expiredOrders: 0, refundedOrders: 1, refundedMinor: 30000, remainingPendingOrders: 0, remainingPaidOrders: 1,
      },
    });
    expect((await db.select().from(orders).where(eq(orders.id, h2.value.orderId)))[0]?.status).toBe('refunded');
  });

  it('rejects disallowed gateway returnUrl before mutating order or payments', async () => {
    const h = await holdSeats(db, { userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
    if (!h.ok) throw new Error('hold failed');
    const strictSim = { ...sim, validateReturnUrl: (u: string) => new URL(u).origin === 'http://localhost:3000' };
    const res = await startCheckout(db, { simulator: strictSim }, {
      userId: fx.userIds[0]!, orderCode: h.value.code, gateway: 'simulator', locale: 'en',
      returnUrl: 'https://evil.example/phish',
    });
    expect(res).toEqual({ ok: false, error: 'INVALID_BILLING' });
    expect(await db.select().from(payments).where(eq(payments.orderId, h.value.orderId))).toHaveLength(0);
  });
});
