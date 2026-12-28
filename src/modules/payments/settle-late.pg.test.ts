import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orders, raceDays, refunds, seatClaims, users } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { holdSeats, type HeldOrder, type HoldError, type Result } from '@/modules/booking';
import { race, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import type { SettleOutcome } from './events';
import { settlePayment } from './settle';
import {
  countRows,
  expireOrderInDb,
  holdAndCreatePayment,
  makeSucceededEvent,
  resetPhase4State,
} from './settle-test-fixtures';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

beforeEach(async () => {
  await resetPhase4State(db);
  fx = await seedBookingFixture(db, 20);
});

afterAll(async () => {
  await pgDb.drop();
});

describe('settlePayment late payment reclamation', () => {
  it('tiền về muộn, ghế còn trống: PAID_LATE, có vé', async () => {
    const { order, payment } = await holdAndCreatePayment(db, fx, {
      seatIds: [fx.finishSeats[0]!, fx.finishSeats[1]!],
      gatewayRef: 'sim_late_ok',
    });
    await expireOrderInDb(db, order.orderId);
    const outcome = await settlePayment(
      db,
      makeSucceededEvent({ eventId: 'e_late_ok', gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor }),
    );
    expect(outcome).toBe('PAID_LATE');
    expect(await countRows(db, 'tickets')).toBe(2);
    expect(await countRows(db, 'invoices')).toBe(1);
    expect((await db.select().from(orders))[0]?.status).toBe('paid');
  });

  it('tiền về muộn, mất 1 trong 3 ghế: REFUNDED 100%, không vé nào, 2 ghế kia vẫn trống', async () => {
    const [s0, s1, s2] = fx.finishSeats;
    const { order, payment } = await holdAndCreatePayment(db, fx, { seatIds: [s0!, s1!, s2!], gatewayRef: 'sim_late_1lost' });
    await expireOrderInDb(db, order.orderId);
    expect((await holdSeats(db, { userId: fx.userIds[1]!, raceDayId: fx.raceDayId, seatIds: [s1!], locale: 'en' })).ok).toBe(true);

    const outcome = await settlePayment(
      db,
      makeSucceededEvent({ eventId: 'e_late_1lost', gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor }),
    );
    expect(outcome).toBe('REFUNDED');
    expect(await countRows(db, 'tickets')).toBe(0);
    const claims = await db.select().from(seatClaims);
    expect(claims).toHaveLength(1);
    expect(claims[0]?.seatId).toBe(s1);
    expect((await db.select().from(refunds))[0]?.amountMinor).toBe(order.totalMinor);
  });
});

describe('settlePayment late race and replacement order', () => {
  it('tiền về muộn đúng lúc người khác giữ ghế, lặp 50 lần: hoặc có vé hoặc được hoàn, không bao giờ cả hai', async () => {
    for (let i = 0; i < 50; i++) {
      const seatId = fx.finishSeats[i % 10]!;
      const userB = fx.userIds[1]!;
      await db.execute(sql`
        TRUNCATE TABLE seat_claims, tickets, refunds, invoices, invoice_counters, outbox, payment_events, payments, order_items, orders RESTART IDENTITY CASCADE
      `);
      const { order, payment } = await holdAndCreatePayment(db, fx, { userIndex: 0, seatIds: [seatId], gatewayRef: `race_${i}` });
      await expireOrderInDb(db, order.orderId);

      const [settleRes, holdRes] = await race<SettleOutcome | Result<HeldOrder, HoldError>>(pgDb.pool, 2, (cdb, idx) =>
        idx === 0
          ? settlePayment(cdb, makeSucceededEvent({ eventId: `r_${i}`, gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor }))
          : holdSeats(cdb, { userId: userB, raceDayId: fx.raceDayId, seatIds: [seatId], locale: 'en' }),
      );
      const settleOutcome = settleRes as SettleOutcome;
      const gotHold = (holdRes as Result<HeldOrder, HoldError>).ok;
      if (settleOutcome === 'PAID_LATE') {
        expect(gotHold).toBe(false);
        expect(await countRows(db, 'tickets')).toBe(1);
        expect(await countRows(db, 'refunds')).toBe(0);
      } else {
        expect(settleOutcome).toBe('REFUNDED');
        expect(gotHold).toBe(true);
        expect(await countRows(db, 'tickets')).toBe(0);
        expect(await countRows(db, 'refunds')).toBe(1);
      }
    }
  }, 60_000);

  it('tiền về cho đơn cancelled: REFUNDED, đơn pending mới của khách còn nguyên', async () => {
    const { order: oldOrder, payment } = await holdAndCreatePayment(db, fx, { seatIds: [fx.finishSeats[0]!], gatewayRef: 'sim_old' });
    const rehold = await holdSeats(db, { userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[1]!], locale: 'en' });
    expect(rehold.ok).toBe(true);
    if (!rehold.ok) return;
    expect((await db.select().from(orders).where(eq(orders.id, oldOrder.orderId)))[0]?.status).toBe('cancelled');

    const outcome = await settlePayment(
      db,
      makeSucceededEvent({ eventId: 'e_old', gatewayRef: payment.gatewayRef, amountMinor: oldOrder.totalMinor }),
    );
    expect(outcome).toBe('REFUNDED');
    expect((await db.select().from(orders).where(eq(orders.id, oldOrder.orderId)))[0]?.status).toBe('cancelled');
    expect((await db.select().from(orders).where(eq(orders.id, rehold.value.orderId)))[0]?.status).toBe('pending');
    expect(await countRows(db, 'tickets')).toBe(0);
    expect((await db.select().from(refunds))[0]?.amountMinor).toBe(oldOrder.totalMinor);
  });
});

describe('settlePayment late hard-ineligibility rules', () => {
  it.each(['vượt 6 vé', 'ngày đua đã đóng', 'ngày đua đã huỷ', 'tài khoản đã xoá'] as const)(
    'tiền về muộn khi %s: REFUNDED',
    async (scenario) => {
      const { order, payment, userId } = await holdAndCreatePayment(db, fx, {
        seatIds: [fx.finishSeats[0]!],
        gatewayRef: `sim_${scenario}`,
      });
      await expireOrderInDb(db, order.orderId);

      if (scenario === 'vượt 6 vé') {
        const extra = await holdAndCreatePayment(db, fx, {
          seatIds: fx.finishSeats.slice(1, 7),
          gatewayRef: 'sim_6other',
        });
        expect(await settlePayment(db, makeSucceededEvent({ eventId: 'e_6', gatewayRef: extra.payment.gatewayRef, amountMinor: extra.order.totalMinor }))).toBe('PAID');
      } else if (scenario === 'ngày đua đã đóng') {
        await db.update(raceDays).set({ status: 'closed' }).where(eq(raceDays.id, fx.raceDayId));
      } else if (scenario === 'ngày đua đã huỷ') {
        await db.update(raceDays).set({ status: 'cancelled' }).where(eq(raceDays.id, fx.raceDayId));
      } else {
        await db.delete(users).where(eq(users.id, userId));
      }

      const outcome = await settlePayment(
        db,
        makeSucceededEvent({ eventId: `e_${scenario}`, gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor }),
      );
      expect(outcome).toBe('REFUNDED');
      const ref = (await db.select().from(refunds).where(eq(refunds.paymentId, payment.id)))[0];
      expect(ref?.amountMinor).toBe(order.totalMinor);
    },
  );
});
