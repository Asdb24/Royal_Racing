import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { queryRows, type Db } from '@/db/client';
import { addOns, orderAddOns, payments, raceDayAddOns, raceDays, refunds, tickets } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { holdSeats } from '@/modules/booking';
import { dbNow, race, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { findCancelledRaceDaysNeedingRefund } from '@/modules/outbox';
import { cancelTicket } from '@/modules/tickets';
import { startCheckout } from './checkout';
import { cancelRaceDay, refundOrder } from './refunds';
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

afterAll(async () => {
  await pgDb.drop();
});

beforeEach(async () => {
  await resetPhase4State(db);
  fx = await seedBookingFixture(db, 30);
  const now = await dbNow(db);
  await db
    .update(raceDays)
    .set({ firstRaceAt: new Date(now.getTime() + 240 * 3_600_000) })
    .where(eq(raceDays.id, fx.raceDayId));
});

async function buySeats(userIndex: number, seatIndices: number[]) {
  const ref = `used_${userIndex}_${seatIndices[0]}`;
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

describe('cancelRaceDay used tickets and concurrent cancellations', () => {
  it('E: refunds scanned/used tickets 100% when organiser cancels race day and preserves usedAt', async () => {
    const purchase = await buySeats(0, [0, 1]);
    const presetUsedAt = new Date('2026-12-28T05:00:00.000Z');
    await db
      .update(tickets)
      .set({ status: 'used', usedAt: presetUsedAt })
      .where(eq(tickets.id, purchase.ticketRows[0]!.id));

    const admin = await seedAdminActor(db);
    await cancelRaceDay(db, admin, { raceDayId: fx.raceDayId, note: 'weather' });
    expect(await totalRefunded(purchase.order.orderId)).toBe(60000);

    const after = await db.select().from(tickets).where(eq(tickets.orderId, purchase.order.orderId));
    const tUsed = after.find((t) => t.id === purchase.ticketRows[0]!.id);
    const tValid = after.find((t) => t.id === purchase.ticketRows[1]!.id);
    expect(tUsed?.status).toBe('cancelled');
    expect(tUsed?.usedAt?.getTime()).toBe(presetUsedAt.getTime());
    expect(tValid?.status).toBe('cancelled');
    expect(tValid?.usedAt).toBeNull();

    // Re-running cancelRaceDay must not refund again
    await cancelRaceDay(db, admin, { raceDayId: fx.raceDayId, note: 'rerun' });
    expect(await totalRefunded(purchase.order.orderId)).toBe(60000);
  });

  it('populates usedAt when null on used ticket cancellation, keeps admin refund skipping used, and detects used-only cancelled day', async () => {
    const usedOnly = await buySeats(0, [0]);
    const mixed = await buySeats(1, [1, 2]);
    await db.update(tickets).set({ status: 'used' }).where(eq(tickets.id, usedOnly.ticketRows[0]!.id));
    await db.update(tickets).set({ status: 'used' }).where(eq(tickets.id, mixed.ticketRows[0]!.id));

    const admin = await seedAdminActor(db);
    // Admin refund MUST still skip used tickets
    expect(await refundOrder(db, admin, { orderId: usedOnly.order.orderId, note: 'skip used' })).toEqual({
      ok: false,
      error: 'NOT_REFUNDABLE',
    });
    expect(await refundOrder(db, admin, { orderId: mixed.order.orderId, note: 'valid only' })).toMatchObject({
      ok: true,
      value: { refundMinor: 30000 },
    });

    await db.update(raceDays).set({ status: 'cancelled' }).where(eq(raceDays.id, fx.raceDayId));
    expect(await findCancelledRaceDaysNeedingRefund(db)).toEqual([fx.raceDayId]);

    await cancelRaceDay(db, admin, { raceDayId: fx.raceDayId, note: 'day cancelled' });
    expect(await findCancelledRaceDaysNeedingRefund(db)).toEqual([]);
    expect(await totalRefunded(usedOnly.order.orderId)).toBe(30000);
    expect(await totalRefunded(mixed.order.orderId)).toBe(60000);
    expect((await db.select().from(tickets).where(eq(tickets.id, usedOnly.ticketRows[0]!.id)))[0]?.usedAt).not.toBeNull();
  });
});

describe('admin partial refund add-on isolation', () => {
  it('admin refundOrder keeps active add-ons when a used ticket remains, while cancelRaceDay refunds both', async () => {
    const [ao] = await db.insert(addOns).values({ kind: 'parking', nameEn: 'Parking', nameJa: '駐車', nameVi: 'Đỗ xe' }).returning();
    const [rdao] = await db.insert(raceDayAddOns).values({ raceDayId: fx.raceDayId, addOnId: ao!.id, priceMinor: 2000, currency: 'JPY', capacity: 5 }).returning();
    const sim = createSimulatorGateway({ secret: 'x'.repeat(40), siteUrl: 'http://127.0.0.1' });

    const held = await holdSeats(db, { userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!, fx.finishSeats[1]!], locale: 'en' });
    if (!held.ok) throw new Error('hold failed');
    await startCheckout(db, { simulator: sim }, {
      userId: fx.userIds[0]!, orderCode: held.value.code, gateway: 'simulator', locale: 'en',
      returnUrl: 'http://127.0.0.1/orders/ao', addOns: [{ raceDayAddOnId: rdao!.id, quantity: 1 }],
    });
    await settlePayment(db, makeSucceededEvent({ eventId: 'evt_ao_used', gatewayRef: `sim_1_${held.value.code}`, amountMinor: 62000 }));
    const ts = await db.select().from(tickets).where(eq(tickets.orderId, held.value.orderId));
    await db.update(tickets).set({ status: 'used' }).where(eq(tickets.id, ts[0]!.id));

    const admin = await seedAdminActor(db);
    expect(await refundOrder(db, admin, { orderId: held.value.orderId, note: 'partial only' })).toMatchObject({
      ok: true, value: { refundMinor: 30000 },
    });
    expect((await db.select().from(orderAddOns))[0]?.cancelledAt).toBeNull();

    await cancelRaceDay(db, admin, { raceDayId: fx.raceDayId, note: 'cancel day' });
    expect((await db.select().from(orderAddOns))[0]?.cancelledAt).not.toBeNull();
    expect(await totalRefunded(held.value.orderId)).toBe(62000);
  });
});

describe('concurrent cancellation and duplicate payment races', () => {
  it('F: concurrent self-cancel, admin refund, and cancelRaceDay refund exact totals once', async () => {
    const purchases: Array<Awaited<ReturnType<typeof buySeats>>> = [];
    for (let i = 0; i < 6; i++) {
      purchases.push(await buySeats(i, [i * 2, i * 2 + 1]));
    }
    const admin = await seedAdminActor(db);
    await race(pgDb.pool, 30, async (cdb, idx) => {
      const p = purchases[idx % 6]!;
      const action = Math.floor(idx / 6);
      if (action < 2) {
        return cancelTicket(cdb, { userId: p.userId, ticketCode: p.ticketRows[action]!.code, expectedAmountMinor: 30000 });
      }
      if (action === 2) {
        return refundOrder(cdb, admin, { orderId: p.order.orderId, note: 'concurrent admin' });
      }
      return cancelRaceDay(cdb, admin, { raceDayId: fx.raceDayId, note: 'concurrent day cancel' });
    });

    for (const p of purchases) {
      expect(await totalRefunded(p.order.orderId)).toBe(60000);
    }
    const remaining = await queryRows<{ c: number }>(db, sql`SELECT count(*)::int AS c FROM tickets WHERE status = 'valid'`);
    expect(Number(remaining[0]?.c)).toBe(0);
  });

  it('G: 20 concurrent settlements across two payments issue 1 ticket and refund duplicate', async () => {
    const held = await holdSeats(db, {
      userId: fx.userIds[0]!,
      raceDayId: fx.raceDayId,
      seatIds: [fx.finishSeats[0]!],
      locale: 'ja',
    });
    if (!held.ok) throw new Error('hold failed');
    await db.insert(payments).values([
      { orderId: held.value.orderId, gateway: 'simulator', gatewayRef: 'g1', amountMinor: 30000, currency: 'JPY', status: 'expired' },
      { orderId: held.value.orderId, gateway: 'stripe', gatewayRef: 'g2', amountMinor: 30000, currency: 'JPY', status: 'open' },
    ]);

    const outcomes = await race(pgDb.pool, 20, (cdb, i) =>
      settlePayment(
        cdb,
        makeSucceededEvent({
          gateway: i % 2 ? 'stripe' : 'simulator',
          eventId: `g_evt_${i}`,
          gatewayRef: i % 2 ? 'g2' : 'g1',
          amountMinor: 30000,
        }),
      ),
    );
    expect(outcomes.filter((o) => o === 'PAID')).toHaveLength(1);
    expect(await totalRefunded(held.value.orderId)).toBe(30000);
    expect(await db.select().from(tickets)).toHaveLength(1);
  });
});
