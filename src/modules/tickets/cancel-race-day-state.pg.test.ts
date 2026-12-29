import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, refunds, tickets } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { dbNow, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { cancelRaceDay, settlePayment } from '@/modules/payments';
import { holdAndCreatePayment, makeSucceededEvent, resetPhase4State, seedAdminActor } from '@/modules/payments/settle-test-fixtures';
import { cancelTicket } from './cancel';
import { listTickets } from './list';

const TICKET_SECRET = 'cancel-state-ticket-secret-0123456';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

afterAll(async () => {
  await pgDb.drop();
});

async function setRaceHours(hours: number) {
  const now = await dbNow(db);
  await db
    .update(raceDays)
    .set({ firstRaceAt: new Date(now.getTime() + hours * 3_600_000) })
    .where(eq(raceDays.id, fx.raceDayId));
}

beforeEach(async () => {
  await resetPhase4State(db);
  fx = await seedBookingFixture(db, 10);
  await setRaceHours(240);
});

async function buyTickets(userIndex: number, seatIndices: number[]) {
  const ref = `crd_state_${userIndex}_${seatIndices[0]}`;
  const held = await holdAndCreatePayment(db, fx, {
    userIndex,
    seatIds: seatIndices.map((idx) => fx.finishSeats[idx]!),
    gatewayRef: ref,
  });
  expect(
    await settlePayment(
      db,
      makeSucceededEvent({ eventId: `evt_${ref}`, gatewayRef: ref, amountMinor: held.payment.amountMinor }),
    ),
  ).toBe('PAID');
  const ticketRows = await db.select().from(tickets).where(eq(tickets.orderId, held.order.orderId));
  return { ...held, ticketRows };
}

async function totalRefunded(orderId: number): Promise<number> {
  const rows = await db.select().from(refunds).where(eq(refunds.orderId, orderId));
  return rows.reduce((sum, row) => sum + row.amountMinor, 0);
}

describe('cancelTicket on cancelled race days', () => {
  it('A: cancelled race day rejects self-cancel with RACE_DAY_CANCELLED so organiser refunds 100%', async () => {
    const purchase = await buyTickets(0, [0]);
    await setRaceHours(100);
    await db.update(raceDays).set({ status: 'cancelled' }).where(eq(raceDays.id, fx.raceDayId));

    const cancelResult = await cancelTicket(db, {
      userId: purchase.userId,
      ticketCode: purchase.ticketRows[0]!.code,
      expectedAmountMinor: 15000,
    });
    expect(cancelResult).toEqual({ ok: false, error: 'RACE_DAY_CANCELLED' });
    expect((await db.select().from(tickets).where(eq(tickets.id, purchase.ticketRows[0]!.id)))[0]?.status).toBe('valid');

    const admin = await seedAdminActor(db);
    await cancelRaceDay(db, admin, { raceDayId: fx.raceDayId, note: 'organiser cancelled' });
    expect(await totalRefunded(purchase.order.orderId)).toBe(30000);
  });

  it('rejects self-cancel on finished race days without mutating DB', async () => {
    const purchase = await buyTickets(0, [0]);
    await db.update(raceDays).set({ status: 'finished' }).where(eq(raceDays.id, fx.raceDayId));

    const cancelResult = await cancelTicket(db, {
      userId: purchase.userId,
      ticketCode: purchase.ticketRows[0]!.code,
      expectedAmountMinor: 30000,
    });
    expect(cancelResult).toEqual({ ok: false, error: 'TOO_LATE' });
    expect((await db.select().from(tickets).where(eq(tickets.id, purchase.ticketRows[0]!.id)))[0]?.status).toBe('valid');
    expect(await db.select().from(refunds)).toHaveLength(0);
  });

  it('listTickets reports organiser full refund for cancelled days and finished status for finished days', async () => {
    const purchase = await buyTickets(0, [0, 1]);
    await db.update(tickets).set({ status: 'used' }).where(eq(tickets.id, purchase.ticketRows[1]!.id));
    await db.update(raceDays).set({ status: 'cancelled' }).where(eq(raceDays.id, fx.raceDayId));

    const cancelledList = await listTickets(db, purchase.userId, { ticketSecret: TICKET_SECRET });
    expect(cancelledList).toHaveLength(2);
    for (const item of cancelledList) {
      expect(item.raceDayStatus).toBe('cancelled');
      expect(item.refundQuote).toEqual({ allowed: false, reason: 'organiser_full_refund' });
    }

    await db.update(raceDays).set({ status: 'finished' }).where(eq(raceDays.id, fx.raceDayId));
    const finishedList = await listTickets(db, purchase.userId, { ticketSecret: TICKET_SECRET });
    const validTicket = finishedList.find((t) => t.id === purchase.ticketRows[0]!.id);
    const usedTicket = finishedList.find((t) => t.id === purchase.ticketRows[1]!.id);
    expect(validTicket?.refundQuote).toEqual({ allowed: false, reason: 'race_day_finished' });
    expect(usedTicket?.refundQuote).toEqual({ allowed: false });
  });
});
