import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { addOns, invoices, orderAddOns, orders, payments, raceDayAddOns, raceDays, refunds, seats, tickets } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { holdGeneral, holdSeats } from '@/modules/booking';
import { dbNow, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { cancelTicket } from '@/modules/tickets';
import { startCheckout } from './checkout';
import { applyRefundWebhookEvent, cancelRaceDay, dispatchRefundToGateway, listFailedRefunds, refundOrder, retryFailedRefund } from './refunds';
import { settlePayment } from './settle';
import { holdAndCreatePayment, makeSucceededEvent, resetPhase4State, seedAdminActor } from './settle-test-fixtures';
import { createSimulatorGateway } from './simulator';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

beforeEach(async () => {
  await resetPhase4State(db);
  fx = await seedBookingFixture(db, 210);
  const now = await dbNow(db);
  await db.update(raceDays).set({ firstRaceAt: new Date(now.getTime() + 10 * 86_400_000) }).where(eq(raceDays.id, fx.raceDayId));
});

afterAll(async () => {
  await pgDb.drop();
});

describe('cancelRaceDay and refundOrder recovery', () => {
  it('huỷ ngày đua có 200 đơn, dừng giữa chừng rồi chạy lại: mỗi đơn hoàn đúng một lần', async () => {
    const extraSeats = await db
      .insert(seats)
      .values(Array.from({ length: 10 }, (_, idx) => ({ standId: fx.finishStandId, block: 1 as const, row: 'Z', number: idx + 1, type: 'standard' as const })))
      .returning({ id: seats.id });
    const reserved200 = [...fx.finishSeats, ...extraSeats.map((s) => s.id)];
    for (let i = 0; i < 200; i++) {
      const held = i < reserved200.length
        ? await holdSeats(db, { userId: fx.userIds[i]!, raceDayId: fx.raceDayId, seatIds: [reserved200[i]!], locale: 'en' })
        : await holdGeneral(db, { userId: fx.userIds[i]!, raceDayId: fx.raceDayId, standId: fx.standingStandId, count: 1, locale: 'en' });
      if (!held.ok) throw new Error(`hold ${i} failed: ${held.error.code}`);
      await db.insert(payments).values({
        orderId: held.value.orderId, gateway: 'simulator', gatewayRef: `crd_${i}`,
        amountMinor: held.value.totalMinor, currency: held.value.currency, status: 'open',
      });
      const res = await settlePayment(db, makeSucceededEvent({ eventId: `crd_e_${i}`, gatewayRef: `crd_${i}`, amountMinor: held.value.totalMinor }));
      expect(res).toBe('PAID');
    }

    const admin = await seedAdminActor(db, 'admin-1');
    await expect(
      cancelRaceDay(db, admin, { raceDayId: fx.raceDayId, note: 'Typhoon' }, {
        onBeforeOrder: (_orderId, phase, index) => { if (phase === 'paid' && index === 73) throw new Error('simulated crash'); },
      }),
    ).rejects.toThrow('simulated crash');

    expect(await db.select().from(refunds)).toHaveLength(73);
    const resumed = await cancelRaceDay(db, admin, { raceDayId: fx.raceDayId, note: 'Typhoon' });
    expect(resumed).toEqual({
      ok: true,
      value: {
        expiredOrders: 0,
        refundedOrders: 127,
        refundedMinor: expect.any(Number),
        remainingPendingOrders: 0,
        remainingPaidOrders: 0,
      },
    });
    expect(await db.select().from(refunds)).toHaveLength(200);
    expect((await db.select().from(tickets)).every((t) => t.status === 'cancelled')).toBe(true);

    const again = await cancelRaceDay(db, admin, { raceDayId: fx.raceDayId, note: 'Typhoon' });
    expect(again).toEqual({
      ok: true,
      value: {
        expiredOrders: 0,
        refundedOrders: 0,
        refundedMinor: 0,
        remainingPendingOrders: 0,
        remainingPaidOrders: 0,
      },
    });
    expect(await db.select().from(refunds)).toHaveLength(200);
  }, 60_000);
});

describe('cancelRaceDay mixed with customer cancellation', () => {
  it('khách đã tự huỷ 1 vé nhận 50%, sau đó ban tổ chức huỷ ngày đua: vé còn hiệu lực và dịch vụ kèm hoàn 100%, vé đã tự huỷ không hoàn thêm', async () => {
    const now = await dbNow(db);
    await db.update(raceDays).set({ firstRaceAt: new Date(now.getTime() + 72 * 3_600_000) }).where(eq(raceDays.id, fx.raceDayId));
    const [ao] = await db.insert(addOns).values({ kind: 'meal', nameEn: 'Meal', nameJa: '弁当', nameVi: 'Suất ăn' }).returning();
    const [rdao] = await db.insert(raceDayAddOns).values({ raceDayId: fx.raceDayId, addOnId: ao!.id, priceMinor: 2500, currency: 'JPY', capacity: 5 }).returning();
    const sim = createSimulatorGateway({ secret: 's'.repeat(32), siteUrl: 'http://localhost:3000' });

    const held = await holdSeats(db, { userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!, fx.finishSeats[1]!], locale: 'en' });
    if (!held.ok) throw new Error('hold failed');
    await startCheckout(db, { simulator: sim }, {
      userId: fx.userIds[0]!, orderCode: held.value.code, gateway: 'simulator', locale: 'en',
      returnUrl: `http://localhost:3000/orders/${held.value.code}`,
      addOns: [{ raceDayAddOnId: rdao!.id, quantity: 1 }],
    });
    await settlePayment(db, makeSucceededEvent({ eventId: 'mix_pay', gatewayRef: `sim_1_${held.value.code}`, amountMinor: 62500 }));
    const trows = await db.select().from(tickets);

    // Self-cancel ticket 0 at 50% -> 15000
    expect(await cancelTicket(db, { userId: fx.userIds[0]!, ticketCode: trows[0]!.code, expectedAmountMinor: 15000 })).toEqual({ ok: true, value: { refundMinor: 15000 } });
    // Cancel race day -> ticket 1 (30000) + meal (2500) = 32500
    const admin = await seedAdminActor(db, 'admin-1');
    const crd = await cancelRaceDay(db, admin, { raceDayId: fx.raceDayId, note: 'Weather' });
    expect(crd).toEqual({
      ok: true,
      value: {
        expiredOrders: 0,
        refundedOrders: 1,
        refundedMinor: 32500,
        remainingPendingOrders: 0,
        remainingPaidOrders: 0,
      },
    });
    expect((await db.select().from(orderAddOns))[0]?.cancelledAt).not.toBeNull();
    const allRefs = await db.select().from(refunds);
    expect(allRefs.reduce((s, r) => s + r.amountMinor, 0)).toBe(47500);
  });
});

describe('refundOrder and failed refund retry', () => {
  it('refundOrder requires note and stays idempotent', async () => {
    const { order, payment } = await holdAndCreatePayment(db, fx, { seatIds: [fx.finishSeats[0]!], gatewayRef: 'adm_1' });
    await settlePayment(db, makeSucceededEvent({ eventId: 'adm_e1', gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor }));
    const admin = await seedAdminActor(db, 'admin-1');
    expect(await refundOrder(db, admin, { orderId: order.orderId, note: '   ' })).toEqual({ ok: false, error: 'NOTE_REQUIRED' });
    const first = await refundOrder(db, admin, { orderId: order.orderId, note: 'Goodwill refund' });
    expect(first.ok).toBe(true);
    const second = await refundOrder(db, admin, { orderId: order.orderId, note: 'Goodwill refund' });
    expect(second).toMatchObject({ ok: true, value: { alreadyRefunded: true } });
    expect(await db.select().from(refunds)).toHaveLength(1);
    expect((await db.select().from(orders))[0]?.status).toBe('refunded');

    const [adjustment] = await db.select().from(invoices).where(eq(invoices.kind, 'adjustment'));
    const customerCopy = JSON.stringify(adjustment?.snapshot);
    expect(customerCopy).toContain('Full refund issued by Royal Racing.');
    expect(customerCopy).not.toContain('admin-1');
    expect(customerCopy).not.toContain('Goodwill refund');
  });

  it('refund.failed: trạng thái failed, admin thấy được, chạy lại dùng khoá mới', async () => {
    const { order, payment } = await holdAndCreatePayment(db, fx, { seatIds: [fx.finishSeats[0]!], gatewayRef: 'rf_1' });
    await settlePayment(db, makeSucceededEvent({ eventId: 'rf_e1', gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor }));
    const admin = await seedAdminActor(db, 'admin-1');
    const res = await refundOrder(db, admin, { orderId: order.orderId, note: 'Test failure' });
    if (!res.ok || !res.value.refundId) throw new Error('expected refund');
    const refundId = res.value.refundId;

    const seenKeys: string[] = [];
    const sim = createSimulatorGateway({
      secret: 's'.repeat(32),
      siteUrl: 'http://localhost:3000',
      onGetRefund: async (ref) => ({ ref, status: 'failed' }),
      onRefund: async (input) => {
        seenKeys.push(input.key);
        return { ref: `re_attempt_${seenKeys.length}`, status: 'sent' };
      },
    });
    expect(await dispatchRefundToGateway(db, { simulator: sim }, { refundId })).toBe('sent');
    expect(await applyRefundWebhookEvent(db, { gateway: 'simulator', eventId: 're_f1', gatewayRef: 're_attempt_1', status: 'failed', reason: 'bank_declined' })).toBe('UPDATED');

    const failedList = await listFailedRefunds(db);
    expect(failedList).toHaveLength(1);
    expect(failedList[0]?.id).toBe(refundId);

    const retry = await retryFailedRefund(db, admin, refundId, { simulator: sim });
    expect(retry.ok).toBe(true);
    if (!retry.ok) return;
    expect(await dispatchRefundToGateway(db, { simulator: sim }, { refundId, attempt: retry.value.attempt })).toBe('sent');
    expect(seenKeys).toHaveLength(2);
    expect(seenKeys[1]).not.toBe(seenKeys[0]);
    expect(await listFailedRefunds(db)).toHaveLength(0);
  });
});
