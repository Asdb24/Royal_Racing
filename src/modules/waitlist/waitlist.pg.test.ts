import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orderItems, orders, payments, seatClaims, settings, waitlistEntries } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { updateStandPrices } from '@/modules/admin';
import {
  extendHold,
  getAvailability,
  getStandSeats,
  holdGeneral,
  holdSeats,
} from '@/modules/booking';
import { settlePayment } from '@/modules/payments';
import { finalizePaidOrder } from '@/modules/payments/settle-late';
import { advanceWaitlistForStand, claimWaitlistOffer, joinWaitlist } from './index';
import {
  buyReservedSeats,
  seedWaitlistWorld,
  truncateWaitlistWorld,
  type WaitlistTestWorld,
} from './waitlist-test-fixtures';

let pgDb: PgTestDb;
let db: Db;
let fx: WaitlistTestWorld;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

afterAll(async () => {
  await pgDb.drop();
});

beforeEach(async () => {
  await truncateWaitlistWorld(db);
  await db.execute(sql`DELETE FROM settings`);
  await db.execute(sql`INSERT INTO settings (key, value) VALUES ('waitlist_offer_minutes', '30'::jsonb) ON CONFLICT (key) DO NOTHING`);
  fx = await seedWaitlistWorld(db, { finishCapacity: 8, standingCapacity: 2, userCount: 10 });
});

describe('waitlist PostgreSQL constraints and core rules', () => {
  it('enforces CHECK constraints on waitlist_entries and seat_claims', async () => {
    // offered without price
    await expect(
      db.execute(sql`
        INSERT INTO waitlist_entries (race_day_id, stand_id, venue_id, user_id, quantity, status, currency)
        VALUES (${fx.raceDayId}, ${fx.finishStandId}, ${fx.venueId}, ${fx.users[0]!}, 1, 'offered', 'JPY')
      `),
    ).rejects.toThrow();

    // claimed without order_id
    await expect(
      db.execute(sql`
        INSERT INTO waitlist_entries (race_day_id, stand_id, venue_id, user_id, quantity, status, offered_price_minor, currency, offer_expires_at, resolved_at)
        VALUES (${fx.raceDayId}, ${fx.finishStandId}, ${fx.venueId}, ${fx.users[0]!}, 1, 'claimed', 10000, 'JPY', clock_timestamp(), clock_timestamp())
      `),
    ).rejects.toThrow();

    const j1 = await db.execute(sql`
      INSERT INTO waitlist_entries (race_day_id, stand_id, venue_id, user_id, quantity, status, offered_price_minor, currency, offer_expires_at)
      VALUES (${fx.raceDayId}, ${fx.finishStandId}, ${fx.venueId}, ${fx.users[0]!}, 1, 'offered', 10000, 'JPY', clock_timestamp() + interval '30 minutes')
      RETURNING id
    `);
    const wlId = Number((j1 as { rows: Array<{ id: number }> }).rows[0]!.id);
    const ord = await holdSeats(db, { userId: fx.users[1]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
    if (!ord.ok) throw new Error('hold failed');

    // waitlist_held with non-null order_id
    await expect(
      db.execute(sql`
        INSERT INTO seat_claims (race_day_id, seat_id, user_id, order_id, waitlist_entry_id, state, expires_at)
        VALUES (${fx.raceDayId}, ${fx.finishSeats[1]!}, ${fx.users[0]!}, ${ord.value.orderId}, ${wlId}, 'waitlist_held', clock_timestamp() + interval '30 minutes')
      `),
    ).rejects.toThrow();

    // sold with non-null waitlist_entry_id
    await expect(
      db.execute(sql`
        INSERT INTO seat_claims (race_day_id, seat_id, user_id, order_id, waitlist_entry_id, state, expires_at)
        VALUES (${fx.raceDayId}, ${fx.finishSeats[2]!}, ${fx.users[0]!}, ${ord.value.orderId}, ${wlId}, 'sold', NULL)
      `),
    ).rejects.toThrow();
  });

  it('enforces strict FIFO when head needs 2 seats and only 1 opens', async () => {
    await buyReservedSeats(db, {
      userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: fx.finishSeats.slice(0, 6), ref: 'fifo_b1',
    });
    await buyReservedSeats(db, {
      userId: fx.users[1]!, raceDayId: fx.raceDayId, seatIds: fx.finishSeats.slice(6, 8), ref: 'fifo_b2',
    });
    const jA = await joinWaitlist(db, { userId: fx.users[2]!, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 2 });
    const jB = await joinWaitlist(db, { userId: fx.users[3]!, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 });
    if (!jA.ok || !jB.ok) throw new Error('join failed');

    // Free 1 seat: A stays waiting, B stays waiting, regular hold is blocked.
    await db.execute(sql`DELETE FROM seat_claims WHERE race_day_id = ${fx.raceDayId} AND seat_id = ${fx.finishSeats[7]!}`);
    await advanceWaitlistForStand(db, fx.raceDayId, fx.finishStandId);
    const rowsAfterOne = await db.select().from(waitlistEntries).orderBy(waitlistEntries.id);
    expect(rowsAfterOne.map((r) => r.status)).toEqual(['waiting', 'waiting']);
    expect(await holdSeats(db, {
      userId: fx.users[4]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[7]!], locale: 'en',
    })).toMatchObject({ ok: false, error: { code: 'WAITLIST_ACTIVE' } });

    // Free 2nd seat: A gets both seats, B still waiting.
    await db.execute(sql`DELETE FROM seat_claims WHERE race_day_id = ${fx.raceDayId} AND seat_id = ${fx.finishSeats[6]!}`);
    await advanceWaitlistForStand(db, fx.raceDayId, fx.finishStandId);
    const rowsAfterTwo = await db.select().from(waitlistEntries).orderBy(waitlistEntries.id);
    expect(rowsAfterTwo.map((r) => r.status)).toEqual(['offered', 'waiting']);
  });
});

describe('waitlist PostgreSQL pricing and limit rules', () => {
  it('snapshots offered_price_minor across admin price changes and refuses hold extensions', async () => {
    await buyReservedSeats(db, {
      userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: fx.finishSeats.slice(0, 6), ref: 'snap_b1',
    });
    await buyReservedSeats(db, {
      userId: fx.users[1]!, raceDayId: fx.raceDayId, seatIds: fx.finishSeats.slice(6, 8), ref: 'snap_b2',
    });
    const jA = await joinWaitlist(db, { userId: fx.users[2]!, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 });
    const jB = await joinWaitlist(db, { userId: fx.users[3]!, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 });
    if (!jA.ok || !jB.ok) throw new Error('join failed');

    await db.execute(sql`DELETE FROM seat_claims WHERE race_day_id = ${fx.raceDayId} AND seat_id = ${fx.finishSeats[7]!}`);
    await advanceWaitlistForStand(db, fx.raceDayId, fx.finishStandId);
    expect((await updateStandPrices(db, fx.admin, {
      raceDayId: fx.raceDayId, expectedVersion: 1, prices: [{ standId: fx.finishStandId, priceMinor: 15000 }],
    })).ok).toBe(true);

    const claimedA = await claimWaitlistOffer(db, { userId: fx.users[2]!, entryId: jA.value.entryId, locale: 'en' });
    expect(claimedA.ok && claimedA.value.totalMinor).toBe(10000);
    if (!claimedA.ok) return;

    await db.insert(settings).values({ key: 'hold_extensions', value: 10 }).onConflictDoUpdate({
      target: settings.key, set: { value: 10 },
    });
    expect(await extendHold(db, { userId: fx.users[2]!, orderId: claimedA.value.orderId }))
      .toEqual({ ok: false, error: 'NO_EXTENSIONS_LEFT' });

    await db.execute(sql`DELETE FROM seat_claims WHERE race_day_id = ${fx.raceDayId} AND seat_id = ${fx.finishSeats[6]!}`);
    await advanceWaitlistForStand(db, fx.raceDayId, fx.finishStandId);
    const [entryB] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, jB.value.entryId));
    expect(entryB?.offeredPriceMinor).toBe(15000);
  });

  it('enforces daily limit across sold + waitlist_held and preserves pending hold on WAITLIST_ACTIVE', async () => {
    await buyReservedSeats(db, {
      userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: fx.finishSeats.slice(0, 4), ref: 'lim_b1',
    });
    await buyReservedSeats(db, {
      userId: fx.users[1]!, raceDayId: fx.raceDayId, seatIds: fx.finishSeats.slice(4, 8), ref: 'lim_b2',
    });
    const j0 = await joinWaitlist(db, { userId: fx.users[0]!, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 2 });
    if (!j0.ok) throw new Error('join failed');
    await db.execute(sql`DELETE FROM seat_claims WHERE race_day_id = ${fx.raceDayId} AND seat_id IN (${fx.finishSeats[6]!}, ${fx.finishSeats[7]!})`);
    await advanceWaitlistForStand(db, fx.raceDayId, fx.finishStandId);

    // User 0 holds 4 sold + 2 waitlist_held = 6. Trying standing hold must fail LIMIT_EXCEEDED.
    expect(await holdGeneral(db, {
      userId: fx.users[0]!, raceDayId: fx.raceDayId, standId: fx.standingStandId, count: 1, locale: 'en',
    })).toMatchObject({ ok: false, error: { code: 'LIMIT_EXCEEDED', limit: 6, have: 6 } });

    // User 2 holds standing seat, then tries finish stand with active waitlist -> standing hold preserved.
    const standingHold = await holdGeneral(db, {
      userId: fx.users[2]!, raceDayId: fx.raceDayId, standId: fx.standingStandId, count: 1, locale: 'en',
    });
    if (!standingHold.ok) throw new Error('standing hold failed');
    const j2 = await joinWaitlist(db, { userId: fx.users[3]!, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 });
    if (!j2.ok) throw new Error('j2 failed');
    await db.execute(sql`DELETE FROM seat_claims WHERE race_day_id = ${fx.raceDayId} AND seat_id = ${fx.finishSeats[5]!}`);
    expect(await holdSeats(db, {
      userId: fx.users[2]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[5]!], locale: 'en',
    })).toMatchObject({ ok: false, error: { code: 'WAITLIST_ACTIVE' } });
    const [stillPending] = await db.select().from(orders).where(eq(orders.id, standingHold.value.orderId));
    expect(stillPending?.status).toBe('pending');
  });
});

describe('waitlist PostgreSQL late payment and expiry rules', () => {
  it('blocks late payment on waitlist_active and handles expired waitlist_held safely without 23514', async () => {
    const heldStanding = await holdGeneral(db, {
      userId: fx.users[0]!, raceDayId: fx.raceDayId, standId: fx.standingStandId, count: 2, locale: 'en',
    });
    if (!heldStanding.ok) throw new Error('hold failed');
    await db.insert(payments).values({
      orderId: heldStanding.value.orderId, gateway: 'simulator', gatewayRef: 'late_wl_1',
      amountMinor: heldStanding.value.totalMinor, currency: 'JPY', status: 'open',
    });
    // Joined while the hold was still live: seats of a dead hold are free again and nobody may queue for them.
    const j1 = await joinWaitlist(db, { userId: fx.users[1]!, raceDayId: fx.raceDayId, standId: fx.standingStandId, quantity: 2 });
    if (!j1.ok) throw new Error('join failed');

    await db.execute(sql`UPDATE orders SET expires_at = clock_timestamp() - interval '5 minutes' WHERE id = ${heldStanding.value.orderId}`);
    await db.execute(sql`UPDATE seat_claims SET expires_at = clock_timestamp() - interval '5 minutes' WHERE order_id = ${heldStanding.value.orderId}`);

    await advanceWaitlistForStand(db, fx.raceDayId, fx.standingStandId);

    // Expire waitlist_held without running cron sweep.
    await db.execute(sql`UPDATE seat_claims SET expires_at = clock_timestamp() - interval '1 minute' WHERE state = 'waitlist_held'`);
    expect(await holdGeneral(db, {
      userId: fx.users[2]!, raceDayId: fx.raceDayId, standId: fx.standingStandId, count: 1, locale: 'en',
    })).toEqual({ ok: false, error: { code: 'SOLD_OUT' } });
    expect((await getAvailability(db, fx.raceDayId)).find((s) => s.standCode === 'standing')?.free).toBe(0);
    const standSeats = await getStandSeats(db, { raceDayId: fx.raceDayId, standCode: 'standing', viewerId: fx.users[1]! });
    expect(standSeats.every((s) => s.state === 'waitlist_held')).toBe(true);

    // Late payment must refund instead of reclaiming.
    const lateOutcome = await settlePayment(db, {
      gateway: 'simulator', eventId: 'ev_late_wl_1', gatewayRef: 'late_wl_1',
      type: 'succeeded', amountMinor: heldStanding.value.totalMinor, currency: 'JPY',
      chargeRef: 'ch_late_wl_1', paidAt: new Date(),
    });
    expect(lateOutcome).toBe('REFUNDED');

    // Defensive check: direct finalizePaidOrder(late: true) clears waitlist_entry_id and does not hit 23514.
    const [ord] = await db.select().from(orders).where(eq(orders.id, heldStanding.value.orderId));
    const [pay] = await db.select().from(payments).where(eq(payments.orderId, heldStanding.value.orderId));
    const [oi] = await db.select().from(orderItems).where(eq(orderItems.orderId, ord!.id));
    await db.transaction((tx) =>
      finalizePaidOrder(tx as unknown as Db, {
        orderId: ord!.id, userId: fx.users[0]!, paymentId: pay!.id,
        items: [{ orderItemId: oi!.id, raceDayId: fx.raceDayId, seatId: oi!.seatId }], late: true, now: new Date(),
      }),
    );
    const [soldClaim] = await db.select().from(seatClaims).where(sql`seat_id = ${oi!.seatId}`);
    expect(soldClaim?.state).toBe('sold');
    expect(soldClaim?.waitlistEntryId).toBeNull();
  });
});
