import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { invoices, orders, raceDays, refunds, seatClaims, tickets } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { dbNow, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { cancelTicket, type CancelTicketStep } from '@/modules/tickets';
import type { SettleStep } from './events';
import { cancelRaceDay } from './refunds';
import { settlePayment } from './settle';
import { countRows, expireOrderInDb, holdAndCreatePayment, makeSucceededEvent, resetPhase4State, seedAdminActor } from './settle-test-fixtures';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;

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

const SETTLE_PAID_STEPS: SettleStep[] = [
  'after_event_insert',
  'after_lock',
  'after_payment_update',
  'after_claims_update',
  'after_tickets_issue',
  'after_invoice_issue',
  'after_outbox_enqueue',
];

const SETTLE_REFUND_STEPS: SettleStep[] = [
  'after_event_insert',
  'after_lock',
  'after_payment_update',
  'after_refund_insert',
  'after_outbox_enqueue',
];

const CANCEL_STEPS: CancelTicketStep[] = [
  'after_lock',
  'after_ticket_cancel',
  'after_claim_delete',
  'after_refund_insert',
  'after_adjustment_issue',
  'after_outbox_enqueue',
];

describe('crash recovery at every transaction step', () => {
  it.each(SETTLE_PAID_STEPS)('settlePayment (PAID) throws at %s: zero half state, retry succeeds', async (failStep) => {
    const { order, payment } = await holdAndCreatePayment(db, fx, { seatIds: [fx.finishSeats[0]!], gatewayRef: `sp_${failStep}` });
    const evt = makeSucceededEvent({ eventId: `e_${failStep}`, gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor });

    await expect(
      settlePayment(db, evt, { onStep: (s) => { if (s === failStep) throw new Error(`boom:${s}`); } }),
    ).rejects.toThrow(`boom:${failStep}`);

    expect(await countRows(db, 'payment_events')).toBe(0);
    expect(await countRows(db, 'tickets')).toBe(0);
    expect(await countRows(db, 'invoices')).toBe(0);
    expect(await countRows(db, 'outbox')).toBe(0);
    expect((await db.select().from(orders))[0]?.status).toBe('pending');
    expect((await db.select().from(seatClaims))[0]?.state).toBe('held');

    expect(await settlePayment(db, evt)).toBe('PAID');
    expect(await countRows(db, 'tickets')).toBe(1);
    expect(await countRows(db, 'invoices')).toBe(1);
    expect(await countRows(db, 'outbox')).toBe(1);
  });

  it.each(SETTLE_REFUND_STEPS)('settlePayment (REFUNDED) throws at %s: zero half state, retry succeeds', async (failStep) => {
    const { order, payment } = await holdAndCreatePayment(db, fx, { seatIds: [fx.finishSeats[0]!], gatewayRef: `sr_${failStep}` });
    await expireOrderInDb(db, order.orderId);
    const evt = makeSucceededEvent({ eventId: `er_${failStep}`, gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor - 100 });

    await expect(
      settlePayment(db, evt, { onStep: (s) => { if (s === failStep) throw new Error(`boom:${s}`); } }),
    ).rejects.toThrow(`boom:${failStep}`);

    expect(await countRows(db, 'payment_events')).toBe(0);
    expect(await countRows(db, 'refunds')).toBe(0);
    expect(await countRows(db, 'outbox')).toBe(0);
    expect((await db.select().from(orders))[0]?.status).toBe('expired');

    expect(await settlePayment(db, evt)).toBe('REFUNDED');
    expect(await countRows(db, 'refunds')).toBe(1);
  });
});

describe('crash recovery for ticket and race day cancellation', () => {
  it.each(CANCEL_STEPS)('cancelTicket throws at %s: zero half state, retry succeeds', async (failStep) => {
    const { order, payment, userId } = await holdAndCreatePayment(db, fx, { seatIds: [fx.finishSeats[0]!], gatewayRef: `ct_${failStep}` });
    expect(await settlePayment(db, makeSucceededEvent({ eventId: `ec_${failStep}`, gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor }))).toBe('PAID');
    const code = (await db.select().from(tickets))[0]!.code;

    await expect(
      cancelTicket(db, { userId, ticketCode: code, expectedAmountMinor: order.totalMinor }, { onStep: (s) => { if (s === failStep) throw new Error(`boom:${s}`); } }),
    ).rejects.toThrow(`boom:${failStep}`);

    expect((await db.select().from(tickets))[0]?.status).toBe('valid');
    expect((await db.select().from(seatClaims))[0]?.state).toBe('sold');
    expect(await countRows(db, 'refunds')).toBe(0);
    expect((await db.select().from(invoices)).filter((i) => i.kind === 'adjustment')).toHaveLength(0);

    expect(await cancelTicket(db, { userId, ticketCode: code, expectedAmountMinor: order.totalMinor })).toEqual({ ok: true, value: { refundMinor: order.totalMinor } });
    expect((await db.select().from(tickets))[0]?.status).toBe('cancelled');
    expect(await countRows(db, 'refunds')).toBe(1);
    expect((await db.select().from(invoices)).filter((i) => i.kind === 'adjustment')).toHaveLength(1);
  });

  it('cancelRaceDay interrupted mid-batch resumes cleanly without partial orders or double refunds', async () => {
    for (let i = 0; i < 6; i++) {
      const { order, payment } = await holdAndCreatePayment(db, fx, { userIndex: i, seatIds: [fx.finishSeats[i]!], gatewayRef: `cr_${i}` });
      expect(await settlePayment(db, makeSucceededEvent({ eventId: `ecr_${i}`, gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor }))).toBe('PAID');
    }
    const admin = await seedAdminActor(db);
    await expect(
      cancelRaceDay(db, admin, { raceDayId: fx.raceDayId, note: 'storm' }, {
        onBeforeOrder: (_oid, phase, idx) => { if (phase === 'paid' && idx === 3) throw new Error('killed'); },
      }),
    ).rejects.toThrow('killed');

    expect(await db.select().from(refunds)).toHaveLength(3);
    const resumed = await cancelRaceDay(db, admin, { raceDayId: fx.raceDayId, note: 'storm' });
    expect(resumed).toMatchObject({ ok: true, value: { refundedOrders: 3 } });
    expect(await db.select().from(refunds)).toHaveLength(6);
    expect((await db.select().from(tickets)).every((t) => t.status === 'cancelled')).toBe(true);
  });
});
