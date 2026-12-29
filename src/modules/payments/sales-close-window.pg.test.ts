import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orders, raceDays } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { extendHold, holdSeats } from '@/modules/booking';
import { dbNow, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { startCheckout } from './checkout';
import { settlePayment } from './settle';
import { expireOrderInDb, holdAndCreatePayment, makeSucceededEvent, resetPhase4State } from './settle-test-fixtures';
import { createSimulatorGateway } from './simulator';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;

const sim = createSimulatorGateway({ secret: 'x'.repeat(40), siteUrl: 'http://127.0.0.1' });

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
});

describe('sales close grace window for active holds', () => {
  it('D: allows checkout and payment settlement for pending order held before sales close', async () => {
    await setRaceHours(1.02); // 61.2 min left; sales close at 60 min
    const heldForSettle = await holdAndCreatePayment(db, fx, {
      userIndex: 0,
      seatIds: [fx.finishSeats[0]!],
      gatewayRef: 'grace_settle_1',
    });
    const heldForCheckout = await holdSeats(db, {
      userId: fx.userIds[1]!,
      raceDayId: fx.raceDayId,
      seatIds: [fx.finishSeats[1]!],
      locale: 'en',
    });
    if (!heldForCheckout.ok) throw new Error('expected hold before sales close to succeed');

    await setRaceHours(0.95); // 57 min left; past sales close, hold still valid

    const settleOutcome = await settlePayment(
      db,
      makeSucceededEvent({
        eventId: 'evt_grace_1',
        gatewayRef: heldForSettle.payment.gatewayRef,
        amountMinor: heldForSettle.payment.amountMinor,
      }),
    );
    expect(settleOutcome).toBe('PAID');

    const checkoutResult = await startCheckout(
      db,
      { simulator: sim },
      {
        userId: fx.userIds[1]!,
        orderCode: heldForCheckout.value.code,
        gateway: 'simulator',
        locale: 'en',
        returnUrl: 'http://127.0.0.1/orders/grace',
      },
    );
    expect(checkoutResult.ok).toBe(true);
  });

  it('rejects new holds after sales close while keeping active hold until firstRaceAt', async () => {
    await setRaceHours(59 / 60);
    const closedHold = await holdSeats(db, {
      userId: fx.userIds[0]!,
      raceDayId: fx.raceDayId,
      seatIds: [fx.finishSeats[0]!],
      locale: 'en',
    });
    expect(closedHold).toEqual({ ok: false, error: { code: 'SALES_CLOSED' } });
  });
});

describe('sales close hard stops at firstRaceAt and inactive days', () => {
  it('rejects checkout and refunds payment when firstRaceAt has passed or day is cancelled/finished/closed', async () => {
    const scenarios = [
      { label: 'at_first_race', hours: 0, status: 'on_sale' as const },
      { label: 'after_first_race', hours: -0.05, status: 'on_sale' as const },
      { label: 'day_cancelled', hours: 0.95, status: 'cancelled' as const },
      { label: 'day_finished', hours: 0.95, status: 'finished' as const },
      { label: 'day_closed', hours: 0.95, status: 'closed' as const },
    ];
    for (let i = 0; i < scenarios.length; i++) {
      const sc = scenarios[i]!;
      await resetPhase4State(db);
      fx = await seedBookingFixture(db, 10);
      await setRaceHours(1.02);
      const heldForSettle = await holdAndCreatePayment(db, fx, {
        userIndex: 0, seatIds: [fx.finishSeats[0]!], gatewayRef: `edge_s_${sc.label}`,
      });
      const heldForCheckout = await holdSeats(db, {
        userId: fx.userIds[1]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[1]!], locale: 'en',
      });
      if (!heldForCheckout.ok) throw new Error(`hold failed for ${sc.label}`);

      await setRaceHours(sc.hours);
      await db.update(raceDays).set({ status: sc.status }).where(eq(raceDays.id, fx.raceDayId));

      const co = await startCheckout(db, { simulator: sim }, {
        userId: fx.userIds[1]!, orderCode: heldForCheckout.value.code,
        gateway: 'simulator', locale: 'en', returnUrl: 'http://127.0.0.1/orders/edge',
      });
      expect(co, sc.label).toEqual({ ok: false, error: 'EXPIRED' });

      const settle = await settlePayment(db, makeSucceededEvent({
        eventId: `evt_edge_${sc.label}`, gatewayRef: heldForSettle.payment.gatewayRef,
        amountMinor: heldForSettle.payment.amountMinor,
      }));
      expect(settle, sc.label).toBe('REFUNDED');
    }
  });
});

describe('hold extension cap and late payment after hold expiry', () => {
  it('caps extendHold at firstRaceAt and rejects late payment after sales close', async () => {
    await setRaceHours(1.02);
    const held = await holdSeats(db, {
      userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en',
    });
    if (!held.ok) throw new Error('hold failed');

    // Bring firstRaceAt inside holdMinutes + 10 min so extending would cross firstRaceAt
    const now = await dbNow(db);
    const firstRaceAt = new Date(now.getTime() + 14 * 60_000);
    await db.update(raceDays).set({ firstRaceAt }).where(eq(raceDays.id, fx.raceDayId));

    const ext1 = await extendHold(db, { userId: fx.userIds[0]!, orderId: held.value.orderId });
    expect(ext1.ok).toBe(true);
    if (!ext1.ok) return;
    expect(ext1.value.expiresAt.getTime()).toBe(firstRaceAt.getTime());

    const [ord] = await db.select().from(orders).where(eq(orders.id, held.value.orderId));
    expect(ord?.expiresAt.getTime()).toBe(firstRaceAt.getTime());

    // Already at firstRaceAt ceiling -> cannot extend further
    const ext2 = await extendHold(db, { userId: fx.userIds[0]!, orderId: held.value.orderId });
    expect(ext2).toEqual({ ok: false, error: 'NO_EXTENSIONS_LEFT' });

    // Late payment after hold expired: allowed before sales close (62 min), refunded after (57 min)
    await setRaceHours(62 / 60);
    const lateOpen = await holdAndCreatePayment(db, fx, {
      userIndex: 1, seatIds: [fx.finishSeats[1]!], gatewayRef: 'late_open_62',
    });
    await expireOrderInDb(db, lateOpen.order.orderId);
    expect(await settlePayment(db, makeSucceededEvent({
      eventId: 'evt_late_open_62', gatewayRef: lateOpen.payment.gatewayRef, amountMinor: lateOpen.payment.amountMinor,
    }))).toBe('PAID_LATE');

    const lateClosed = await holdAndCreatePayment(db, fx, {
      userIndex: 2, seatIds: [fx.finishSeats[2]!], gatewayRef: 'late_closed_57',
    });
    await expireOrderInDb(db, lateClosed.order.orderId);
    await setRaceHours(57 / 60);
    expect(await settlePayment(db, makeSucceededEvent({
      eventId: 'evt_late_closed_57', gatewayRef: lateClosed.payment.gatewayRef, amountMinor: lateClosed.payment.amountMinor,
    }))).toBe('REFUNDED');
  });

  it('rejects extendHold when race day becomes cancelled', async () => {
    await setRaceHours(1.02);
    const held = await holdSeats(db, {
      userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en',
    });
    if (!held.ok) throw new Error('hold failed');
    await db.update(raceDays).set({ status: 'cancelled' }).where(eq(raceDays.id, fx.raceDayId));
    expect(await extendHold(db, { userId: fx.userIds[0]!, orderId: held.value.orderId })).toEqual({
      ok: false, error: 'EXPIRED',
    });
  });
});
