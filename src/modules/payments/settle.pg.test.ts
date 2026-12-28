import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { invoices, orders, outbox, payments, refunds, seatClaims, tickets } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { race, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { settlePayment } from './settle';
import { countRows, holdAndCreatePayment, makeSucceededEvent, resetPhase4State } from './settle-test-fixtures';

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

describe('settlePayment on-time and duplicate protection', () => {
  it('trả tiền đúng hạn: đơn paid, ghế sold, một vé mỗi ghế, một hoá đơn, một email', async () => {
    const { order, payment } = await holdAndCreatePayment(db, fx, {
      seatIds: [fx.finishSeats[0]!, fx.finishSeats[1]!],
      gatewayRef: 'sim_1',
    });
    const outcome = await settlePayment(
      db,
      makeSucceededEvent({ eventId: 'e1', gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor }),
    );
    expect(outcome).toBe('PAID');
    expect((await db.select().from(orders))[0]?.status).toBe('paid');
    const claims = await db.select().from(seatClaims);
    expect(claims).toHaveLength(2);
    expect(claims.every((c) => c.state === 'sold' && c.expiresAt === null)).toBe(true);
    expect(await countRows(db, 'tickets')).toBe(2);
    expect(await countRows(db, 'invoices')).toBe(1);
    const mails = await db.select().from(outbox).where(eq(outbox.kind, 'order_paid_mail'));
    expect(mails).toHaveLength(1);
  });

  it('cùng một sự kiện gửi 20 lần cùng lúc: một bộ vé, một hoá đơn, một email', async () => {
    const { order, payment } = await holdAndCreatePayment(db, fx, {
      seatIds: [fx.finishSeats[0]!, fx.finishSeats[1]!],
      gatewayRef: 'sim_dup20',
    });
    const evt = makeSucceededEvent({ eventId: 'evt_dup', gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor });
    const outcomes = await race(pgDb.pool, 20, (cdb) => settlePayment(cdb, evt));
    expect(outcomes.filter((o) => o === 'PAID')).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'DUPLICATE')).toHaveLength(19);
    expect(await countRows(db, 'tickets')).toBe(2);
    expect(await countRows(db, 'invoices')).toBe(1);
    expect(await db.select().from(outbox).where(eq(outbox.kind, 'order_paid_mail'))).toHaveLength(1);
  });

  it('hai sự kiện khác mã cho cùng thanh toán, cùng lúc: một bộ vé', async () => {
    const { order, payment } = await holdAndCreatePayment(db, fx, {
      seatIds: [fx.finishSeats[0]!],
      gatewayRef: 'sim_2evt',
    });
    const outcomes = await race(pgDb.pool, 2, (cdb, i) =>
      settlePayment(cdb, makeSucceededEvent({ eventId: `evt_${i}`, gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor })),
    );
    expect(outcomes.sort()).toEqual(['DUPLICATE', 'PAID']);
    expect(await countRows(db, 'tickets')).toBe(1);
    expect(await countRows(db, 'invoices')).toBe(1);
  });

  it('expired đến sau succeeded: đơn vẫn paid', async () => {
    const { order, payment } = await holdAndCreatePayment(db, fx, { seatIds: [fx.finishSeats[0]!], gatewayRef: 'sim_exp' });
    expect(await settlePayment(db, makeSucceededEvent({ eventId: 'e_ok', gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor }))).toBe('PAID');
    expect(await settlePayment(db, { gateway: 'simulator', eventId: 'e_exp', gatewayRef: payment.gatewayRef, type: 'expired' })).toBe('DUPLICATE');
    expect((await db.select().from(orders))[0]?.status).toBe('paid');
    expect((await db.select().from(payments))[0]?.status).toBe('succeeded');
  });

  it('declined đến sau succeeded: đơn vẫn paid', async () => {
    const { order, payment } = await holdAndCreatePayment(db, fx, { seatIds: [fx.finishSeats[0]!], gatewayRef: 'sim_dec' });
    expect(await settlePayment(db, makeSucceededEvent({ eventId: 'e_ok', gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor }))).toBe('PAID');
    expect(await settlePayment(db, { gateway: 'simulator', eventId: 'e_dec', gatewayRef: payment.gatewayRef, type: 'declined' })).toBe('DUPLICATE');
    expect((await db.select().from(orders))[0]?.status).toBe('paid');
    expect((await db.select().from(payments))[0]?.status).toBe('succeeded');
  });
});

describe('settlePayment retries, mismatches, and duplicate payments', () => {
  it('declined: đơn vẫn pending, trả lại được, hạn giữ không đổi', async () => {
    const { order, payment } = await holdAndCreatePayment(db, fx, { seatIds: [fx.finishSeats[0]!], gatewayRef: 'sim_retry1' });
    const expiresBefore = order.expiresAt.getTime();
    expect(await settlePayment(db, { gateway: 'simulator', eventId: 'e_dec', gatewayRef: payment.gatewayRef, type: 'declined' })).toBe('DECLINED');
    const [afterDecline] = await db.select().from(orders).where(eq(orders.id, order.orderId));
    expect(afterDecline?.status).toBe('pending');
    expect(afterDecline?.expiresAt.getTime()).toBe(expiresBefore);

    const [p2] = await db.insert(payments).values({
      orderId: order.orderId, gateway: 'simulator', gatewayRef: 'sim_retry2',
      amountMinor: order.totalMinor, currency: order.currency, status: 'open',
    }).returning();
    expect(await settlePayment(db, makeSucceededEvent({ eventId: 'e_ok2', gatewayRef: p2!.gatewayRef, amountMinor: order.totalMinor }))).toBe('PAID');
    expect(await countRows(db, 'tickets')).toBe(1);
  });

  it('số tiền hoặc tiền tệ khác đơn: không xuất vé, hoàn đúng số đã thu', async () => {
    const { order, payment } = await holdAndCreatePayment(db, fx, { seatIds: [fx.finishSeats[0]!], gatewayRef: 'sim_mm' });
    const outcome = await settlePayment(
      db,
      makeSucceededEvent({ eventId: 'e_mm', gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor - 500 }),
    );
    expect(outcome).toBe('REFUNDED');
    expect(await countRows(db, 'tickets')).toBe(0);
    expect(await countRows(db, 'invoices')).toBe(0);
    const [ref] = await db.select().from(refunds);
    expect(ref?.reason).toBe('amount_mismatch');
    expect(ref?.amountMinor).toBe(order.totalMinor - 500);
  });

  it('hai thanh toán thành công cho một đơn: thanh toán thứ hai được hoàn 100%', async () => {
    const { order, payment: p1 } = await holdAndCreatePayment(db, fx, { seatIds: [fx.finishSeats[0]!], gatewayRef: 'sim_dp1' });
    const [p2] = await db.insert(payments).values({
      orderId: order.orderId, gateway: 'stripe', gatewayRef: 'cs_dp2',
      amountMinor: order.totalMinor, currency: order.currency, status: 'expired',
    }).returning();
    expect(await settlePayment(db, makeSucceededEvent({ eventId: 'e1', gatewayRef: p1.gatewayRef, amountMinor: order.totalMinor }))).toBe('PAID');
    expect(await settlePayment(db, makeSucceededEvent({ gateway: 'stripe', eventId: 'e2', gatewayRef: p2!.gatewayRef, amountMinor: order.totalMinor }))).toBe('REFUNDED');
    expect(await countRows(db, 'tickets')).toBe(1);
    expect(await countRows(db, 'invoices')).toBe(1);
    const refRows = await db.select().from(refunds);
    expect(refRows).toHaveLength(1);
    expect(refRows[0]?.paymentId).toBe(p2!.id);
    expect(refRows[0]?.amountMinor).toBe(order.totalMinor);
    expect((await db.select().from(tickets))[0]?.orderId).toBe(order.orderId);
    expect((await db.select().from(invoices))[0]?.orderId).toBe(order.orderId);
  });

  it('UNKNOWN_PAYMENT không nuốt mất eventId để cổng thử lại sau', async () => {
    const first = await settlePayment(db, makeSucceededEvent({ eventId: 'evt_early', gatewayRef: 'not_yet', amountMinor: 30000 }));
    expect(first).toBe('UNKNOWN_PAYMENT');
    expect(await countRows(db, 'payment_events')).toBe(0);
    await db.execute(sql`SELECT 1`);
  });
});
