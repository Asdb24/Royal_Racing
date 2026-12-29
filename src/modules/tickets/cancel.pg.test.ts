import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { addOns, invoices, orderAddOns, orders, raceDayAddOns, raceDays, refunds, seatClaims, tickets } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { holdSeats } from '@/modules/booking';
import { dbNow, race, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { settlePayment, startCheckout } from '@/modules/payments';
import { holdAndCreatePayment, makeSucceededEvent, resetPhase4State } from '@/modules/payments/settle-test-fixtures';
import { createSimulatorGateway } from '@/modules/payments/simulator';
import { cancelTicket } from './cancel';
import { listTickets } from './list';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;
const TICKET_SECRET = 'ticket-cancel-secret-0123456789abc';
const sim = createSimulatorGateway({ secret: 'sim-cancel-secret-0123456789abcdef', siteUrl: 'http://localhost:3000' });

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

beforeEach(async () => {
  await resetPhase4State(db);
  fx = await seedBookingFixture(db, 10);
  const now = await dbNow(db);
  await db.update(raceDays).set({ firstRaceAt: new Date(now.getTime() + 10 * 86_400_000) }).where(eq(raceDays.id, fx.raceDayId));
});

afterAll(async () => {
  await pgDb.drop();
});

async function buySeats(seatIds: number[], userIndex = 0, ref = 'buy_1') {
  const { order, payment, userId } = await holdAndCreatePayment(db, fx, { userIndex, seatIds, gatewayRef: ref });
  const res = await settlePayment(db, makeSucceededEvent({ eventId: `evt_${ref}`, gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor }));
  if (res !== 'PAID') throw new Error(`Expected PAID, got ${res}`);
  const trows = await db.select().from(tickets).where(eq(tickets.orderId, order.orderId));
  return { order, payment, userId, tickets: trows };
}

describe('cancelTicket concurrency and add-on handling', () => {
  it('huỷ cùng một vé 20 lần cùng lúc: một lần hoàn, một phiếu điều chỉnh', async () => {
    const { userId, tickets: trows } = await buySeats([fx.finishSeats[0]!], 0, 'dup20');
    const code = trows[0]!.code;
    const results = await race(pgDb.pool, 20, (cdb) =>
      cancelTicket(cdb, { userId, ticketCode: code, expectedAmountMinor: 30000 }),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error === 'ALREADY_CANCELLED')).toHaveLength(19);
    expect(await db.select().from(refunds)).toHaveLength(1);
    expect((await db.select().from(invoices)).filter((i) => i.kind === 'adjustment')).toHaveLength(1);
  });

  it('huỷ hai vé của một đơn cùng lúc: hai lần hoàn, tổng bằng tổng từng vé', async () => {
    const { userId, tickets: trows } = await buySeats([fx.finishSeats[0]!, fx.finishSeats[1]!], 0, 'two_conc');
    const results = await race(pgDb.pool, 2, (cdb, i) =>
      cancelTicket(cdb, { userId, ticketCode: trows[i]!.code, expectedAmountMinor: 30000 }),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    const refRows = await db.select().from(refunds);
    expect(refRows).toHaveLength(2);
    expect(refRows.reduce((s, r) => s + r.amountMinor, 0)).toBe(60000);
    expect((await db.select().from(orders))[0]?.status).toBe('refunded');
  });

  it('huỷ vé cuối cùng thì hoàn cả dịch vụ kèm theo cùng tỉ lệ, số suất mở lại', async () => {
    const now = await dbNow(db);
    await db.update(raceDays).set({ firstRaceAt: new Date(now.getTime() + 72 * 3_600_000) }).where(eq(raceDays.id, fx.raceDayId));
    const [ao] = await db.insert(addOns).values({ kind: 'parking', nameEn: 'Parking', nameJa: '駐車券', nameVi: 'Đỗ xe' }).returning();
    const [rdao] = await db.insert(raceDayAddOns).values({ raceDayId: fx.raceDayId, addOnId: ao!.id, priceMinor: 1000, currency: 'JPY', capacity: 1 }).returning();

    const held = await holdSeats(db, { userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!, fx.finishSeats[1]!], locale: 'en' });
    if (!held.ok) throw new Error('hold failed');
    const checkout = await startCheckout(db, { simulator: sim }, {
      userId: fx.userIds[0]!, orderCode: held.value.code, gateway: 'simulator', locale: 'en',
      returnUrl: `http://localhost:3000/orders/${held.value.code}`,
      addOns: [{ raceDayAddOnId: rdao!.id, quantity: 1 }],
    });
    expect(checkout.ok).toBe(true);
    await settlePayment(db, makeSucceededEvent({ eventId: 'ao_pay', gatewayRef: `sim_1_${held.value.code}`, amountMinor: 61000 }));
    const trows = await db.select().from(tickets);

    // First ticket: no add-on refunded (50% of 30000 = 15000)
    expect(await cancelTicket(db, { userId: fx.userIds[0]!, ticketCode: trows[0]!.code, expectedAmountMinor: 15000 })).toEqual({ ok: true, value: { refundMinor: 15000 } });
    expect((await db.select().from(orderAddOns))[0]?.cancelledAt).toBeNull();
    // Second (last) ticket: 50% of 30000 + 50% of 1000 = 15500
    expect(await cancelTicket(db, { userId: fx.userIds[0]!, ticketCode: trows[1]!.code, expectedAmountMinor: 15500 })).toEqual({ ok: true, value: { refundMinor: 15500 } });
    expect((await db.select().from(orderAddOns))[0]?.cancelledAt).not.toBeNull();

    // Slot is now free for another buyer
    const held2 = await holdSeats(db, { userId: fx.userIds[1]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[2]!], locale: 'en' });
    if (!held2.ok) throw new Error('hold2 failed');
    const checkout2 = await startCheckout(db, { simulator: sim }, {
      userId: fx.userIds[1]!, orderCode: held2.value.code, gateway: 'simulator', locale: 'en',
      returnUrl: `http://localhost:3000/orders/${held2.value.code}`,
      addOns: [{ raceDayAddOnId: rdao!.id, quantity: 1 }],
    });
    expect(checkout2.ok).toBe(true);
  });
});

describe('cancelTicket boundary, ownership, and QR visibility', () => {
  it('mốc giờ trôi qua giữa lúc xem và lúc bấm: AMOUNT_CHANGED, chưa huỷ gì', async () => {
    const now = await dbNow(db);
    await db.update(raceDays).set({ firstRaceAt: new Date(now.getTime() + 100 * 3_600_000) }).where(eq(raceDays.id, fx.raceDayId));
    const { userId, tickets: trows } = await buySeats([fx.finishSeats[0]!], 0, 'boundary');
    const res = await cancelTicket(db, { userId, ticketCode: trows[0]!.code, expectedAmountMinor: 30000 });
    expect(res).toEqual({ ok: false, error: 'AMOUNT_CHANGED' });
    expect((await db.select().from(tickets))[0]?.status).toBe('valid');
    expect(await db.select().from(refunds)).toHaveLength(0);
  });

  it('huỷ xong ghế trống ngay và người khác mua được; vé của người khác trả NOT_FOUND; QR ẩn sau khi huỷ', async () => {
    const { userId, tickets: trows } = await buySeats([fx.finishSeats[0]!], 0, 'reopen');
    expect(await cancelTicket(db, { userId: fx.userIds[1]!, ticketCode: trows[0]!.code, expectedAmountMinor: 30000 })).toEqual({ ok: false, error: 'NOT_FOUND' });

    const beforeList = await listTickets(db, userId, { ticketSecret: TICKET_SECRET });
    expect(beforeList[0]?.qrPayload).toMatch(/^RR1\./);
    expect(await listTickets(db, fx.userIds[1]!, { ticketSecret: TICKET_SECRET })).toEqual([]);

    expect(await cancelTicket(db, { userId, ticketCode: trows[0]!.code, expectedAmountMinor: 30000 })).toEqual({ ok: true, value: { refundMinor: 30000 } });
    expect(await db.select().from(seatClaims)).toHaveLength(0);
    const afterList = await listTickets(db, userId, { ticketSecret: TICKET_SECRET });
    expect(afterList[0]?.qrPayload).toBeNull();

    const { order: rebuy } = await holdAndCreatePayment(db, fx, { userIndex: 1, seatIds: [fx.finishSeats[0]!], gatewayRef: 'rebuy_1' });
    expect(await settlePayment(db, makeSucceededEvent({ eventId: 'rebuy_evt', gatewayRef: 'rebuy_1', amountMinor: rebuy.totalMinor }))).toBe('PAID');
  });
});
