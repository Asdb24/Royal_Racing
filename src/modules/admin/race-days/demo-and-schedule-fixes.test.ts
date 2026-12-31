import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { lotteries, orders, raceAlerts, raceDays, raceDayStands, stands, waitlistEntries } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { adminCancelRaceDay } from '@/modules/admin/orders/cancel-race-day';
import { getLimits } from '@/modules/booking';
import { enableDemoModeForTest } from '@/modules/demo/demo-test-fixtures';
import { createPackage, setPackageDays } from '@/modules/packages';

enableDemoModeForTest();
import { createOnSalePackage, dbNow, seedPackageWorld, type PackageTestWorld } from '@/modules/packages/package-test-fixtures';
import { setRaceDayGateOpen } from './gate-open';
import { updateStandPrices } from './prices';
import { checkPackageDiscountFloor } from './prices-packages';
import { updateRaceDaySchedule } from './schedule';
import { changeRaceDayStatus } from './status';

let db: Db;
let fx: PackageTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedPackageWorld(db);
});

let orderSeq = 0;
async function seedOrder(dayId: number, status: 'paid' | 'expired' | 'refunded', isDemo = false) {
  const now = await dbNow(db);
  orderSeq += 1;
  await db.insert(orders).values({
    code: `RR234567${String(orderSeq + 1).padStart(2, '9')}`.slice(0, 10),
    userId: isDemo ? fx.demoUser : fx.users[0]!,
    raceDayId: dayId,
    status,
    currency: 'JPY',
    totalMinor: 10_000,
    locale: 'en',
    expiresAt: new Date(now.getTime() + 600_000),
    isDemo,
  });
}

async function seedLottery(dayId: number, status: 'scheduled' | 'open' | 'claim_window' | 'completed', isDemo = false) {
  const now = await dbNow(db);
  const revealed = status === 'claim_window' || status === 'completed';
  const hex64 = 'a'.repeat(64);
  await db.insert(lotteries).values({
    raceDayId: dayId,
    status,
    registrationOpensAt: new Date(now.getTime() + 86_400_000),
    registrationClosesAt: new Date(now.getTime() + 10 * 86_400_000),
    claimEndsAt: status === 'claim_window' ? new Date(now.getTime() + 15 * 86_400_000) : null,
    seedCommitment: hex64,
    seedSecretCiphertext: `v1:${'0'.repeat(24)}:${'1'.repeat(32)}:${'2'.repeat(128)}`,
    seedRevealed: revealed ? hex64 : null,
    entriesDigest: revealed ? hex64 : null,
    standCapacities: revealed ? {} : null,
    drawnAt: revealed ? now : null,
    isDemo,
  });
}

async function testDemoAdminAllowedWithoutRealOnSaleAlerts() {
  const dayId = fx.dayIds[2];
  await db.insert(raceDayStands).values({
    raceDayId: dayId, standId: fx.finishStandId, venueId: fx.venueId, priceMinor: 10_000, currency: 'JPY',
  });
  const cases: Array<{ label: string; rows: Array<typeof raceAlerts.$inferInsert> }> = [
    {
      label: 'real day notifyOnSale false',
      rows: [{ userId: fx.users[0]!, raceDayId: dayId, raceSeriesId: null, notifyOnSale: false, notifyDateConfirmed: true, notifyTimeChanged: false }],
    },
    {
      label: 'real series notifyOnSale false',
      rows: [{ userId: fx.users[0]!, raceDayId: null, raceSeriesId: fx.seriesId, notifyOnSale: false, notifyDateConfirmed: true, notifyTimeChanged: false }],
    },
    {
      label: 'demo day notifyOnSale true',
      rows: [{ userId: fx.demoUser, raceDayId: dayId, raceSeriesId: null, notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false }],
    },
    {
      label: 'demo series notifyOnSale true',
      rows: [{ userId: fx.demoUser, raceDayId: null, raceSeriesId: fx.seriesId, notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false }],
    },
  ];
  for (const c of cases) {
    await db.delete(raceAlerts);
    await db.update(raceDays).set({ status: 'draft' }).where(eq(raceDays.id, dayId));
    await db.insert(raceAlerts).values(c.rows);
    expect((await changeRaceDayStatus(db, fx.demoAdmin, { raceDayId: dayId, from: 'draft', to: 'on_sale' })).ok, c.label).toBe(true);
    expect((await changeRaceDayStatus(db, fx.demoAdmin, { raceDayId: dayId, from: 'on_sale', to: 'closed' })).ok, c.label).toBe(true);
    expect((await changeRaceDayStatus(db, fx.demoAdmin, { raceDayId: dayId, from: 'closed', to: 'on_sale' })).ok, c.label).toBe(true);
  }
  const seriesDayId = fx.dayIds[0];
  for (const [label, userId, notifyOnSale] of [
    ['series day real notifyOnSale false', fx.users[0]!, false],
    ['series day demo notifyOnSale true', fx.demoUser, true],
  ] as const) {
    await db.delete(raceAlerts);
    await db.insert(raceAlerts).values({
      userId, raceDayId: null, raceSeriesId: fx.seriesId, notifyOnSale, notifyDateConfirmed: !notifyOnSale, notifyTimeChanged: false,
    });
    await db.update(raceDays).set({ status: 'draft' }).where(eq(raceDays.id, seriesDayId));
    expect((await changeRaceDayStatus(db, fx.demoAdmin, { raceDayId: seriesDayId, from: 'draft', to: 'on_sale' })).ok, label).toBe(true);
    expect((await changeRaceDayStatus(db, fx.demoAdmin, { raceDayId: seriesDayId, from: 'on_sale', to: 'closed' })).ok, label).toBe(true);
    expect((await changeRaceDayStatus(db, fx.demoAdmin, { raceDayId: seriesDayId, from: 'closed', to: 'on_sale' })).ok, label).toBe(true);
  }
}

describe('P2-1 A: draft -> on_sale blocked by real on_sale alert subscribers', () => {
  it('blocks demo admin from opening a draft day with real day or series notify_on_sale alerts', async () => {
    await db.insert(raceDayStands).values({
      raceDayId: fx.dayIds[2], standId: fx.finishStandId, venueId: fx.venueId, priceMinor: 10_000, currency: 'JPY',
    });
    expect(await changeRaceDayStatus(db, fx.demoAdmin, { raceDayId: 999_999, from: 'draft', to: 'on_sale' })).toEqual({ ok: false, error: 'NOT_FOUND' });

    await db.insert(raceAlerts).values({
      userId: fx.users[0]!, raceDayId: fx.dayIds[2], raceSeriesId: null, notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false,
    });
    expect(await changeRaceDayStatus(db, fx.demoAdmin, { raceDayId: fx.dayIds[2], from: 'draft', to: 'on_sale' })).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });

    await db.delete(raceAlerts);
    await db.update(raceDays).set({ status: 'draft' }).where(eq(raceDays.id, fx.dayIds[0]));
    await db.insert(raceAlerts).values({
      userId: fx.users[0]!, raceDayId: null, raceSeriesId: fx.seriesId, notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false,
    });
    expect(await changeRaceDayStatus(db, fx.demoAdmin, { raceDayId: fx.dayIds[0], from: 'draft', to: 'on_sale' })).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });

    await db.delete(raceAlerts);
    await db.insert(raceAlerts).values([
      { userId: fx.users[0]!, raceDayId: fx.dayIds[2], raceSeriesId: null, notifyOnSale: false, notifyDateConfirmed: true, notifyTimeChanged: false },
      { userId: fx.demoUser, raceDayId: fx.dayIds[2], raceSeriesId: null, notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false },
    ]);
    expect((await changeRaceDayStatus(db, fx.demoAdmin, { raceDayId: fx.dayIds[2], from: 'draft', to: 'on_sale' })).ok).toBe(true);
  });

  it('keeps a demo admin from closing, reopening or cancelling a day real visitors wait for', async () => {
    const dayId = fx.dayIds[0];
    await db.insert(raceAlerts).values({
      userId: fx.users[0]!, raceDayId: dayId, raceSeriesId: null, notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false,
    });
    const refused = { ok: false, error: 'DEMO_READ_ONLY' };
    expect(await changeRaceDayStatus(db, fx.demoAdmin, { raceDayId: dayId, from: 'on_sale', to: 'closed' })).toEqual(refused);
    await db.update(raceDays).set({ status: 'closed' }).where(eq(raceDays.id, dayId));
    expect(await changeRaceDayStatus(db, fx.demoAdmin, { raceDayId: dayId, from: 'closed', to: 'on_sale' })).toEqual(refused);
    await db.update(raceDays).set({ status: 'draft' }).where(eq(raceDays.id, dayId));
    expect(await adminCancelRaceDay(db, fx.demoAdmin, { raceDayId: dayId, confirmVenueName: 'Tokyo Racecourse', note: 'demo cancel' })).toEqual(refused);
    const [day] = await db.select({ version: raceDays.version }).from(raceDays).where(eq(raceDays.id, dayId));
    expect(await updateStandPrices(db, fx.demoAdmin, {
      raceDayId: dayId, expectedVersion: day!.version, prices: [{ standId: fx.finishStandId, priceMinor: 1 }],
    })).toEqual(refused);
  });
  it('allows demo admin across draft/on_sale/closed transitions when real alert has notifyOnSale false or only demo alert has notifyOnSale true', testDemoAdminAllowedWithoutRealOnSaleAlerts);
});

describe('P2-1 B & P2-8: demo admin blocked by real activity across status, prices, gate, and cancel', () => {
  it('blocks status, prices, and gate for real order, lottery, package, or waitlist', async () => {
    await seedOrder(fx.dayIds[0], 'expired', false);
    expect(await changeRaceDayStatus(db, fx.demoAdmin, { raceDayId: fx.dayIds[0], from: 'on_sale', to: 'closed' })).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });
    expect(await updateStandPrices(db, fx.demoAdmin, { raceDayId: fx.dayIds[0], expectedVersion: 1, prices: [{ standId: fx.finishStandId, priceMinor: 9_000 }] })).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });
    expect(await setRaceDayGateOpen(db, fx.demoAdmin, { raceDayId: fx.dayIds[0], gateOpen: true })).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });

    await seedLottery(fx.dayIds[1], 'completed', false);
    expect(await changeRaceDayStatus(db, fx.demoAdmin, { raceDayId: fx.dayIds[1], from: 'on_sale', to: 'closed' })).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });

    const [d2] = await db.select().from(raceDays).where(eq(raceDays.id, fx.dayIds[2]));
    await db.insert(raceDayStands).values({
      raceDayId: fx.dayIds[2], standId: fx.finishStandId, venueId: fx.venueId, priceMinor: 9_000, currency: 'JPY',
    });
    await db.update(raceDays).set({ status: 'on_sale' }).where(eq(raceDays.id, fx.dayIds[2]));
    await db.insert(waitlistEntries).values({
      raceDayId: fx.dayIds[2], standId: fx.finishStandId, venueId: fx.venueId, userId: fx.users[0]!, quantity: 1, status: 'waiting', currency: 'JPY', isDemo: false,
    });
    expect(await updateStandPrices(db, fx.demoAdmin, { raceDayId: fx.dayIds[2], expectedVersion: d2!.version, prices: [{ standId: fx.finishStandId, priceMinor: 8_000 }] })).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });
  });

  it('blocks adminCancelRaceDay for expired/refunded real order, completed real lottery, unbought real package, and waiting waitlist', async () => {
    const cancelInput = (id: number) => ({ raceDayId: id, confirmVenueName: 'Tokyo Racecourse', note: 'demo cancel' });
    await seedOrder(fx.dayIds[0], 'refunded', false);
    expect(await adminCancelRaceDay(db, fx.demoAdmin, cancelInput(fx.dayIds[0]))).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });

    await seedLottery(fx.dayIds[1], 'completed', false);
    expect(await adminCancelRaceDay(db, fx.demoAdmin, cancelInput(fx.dayIds[1]))).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });

    await db.update(raceDays).set({ status: 'on_sale' }).where(eq(raceDays.id, fx.dayIds[2]));
    await db.insert(raceDayStands).values({
      raceDayId: fx.dayIds[2], standId: fx.finishStandId, venueId: fx.venueId, priceMinor: 11_000, currency: 'JPY',
    });
    await createOnSalePackage(db, fx.admin, fx, { slug: 'real-unbought', raceDayIds: [fx.dayIds[1], fx.dayIds[2]] });
    expect(await adminCancelRaceDay(db, fx.demoAdmin, cancelInput(fx.dayIds[2]))).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });

    const [otherStand] = await db.insert(stands).values({
      venueId: fx.otherVenueId, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish',
    }).returning({ id: stands.id });
    await db.insert(waitlistEntries).values({
      raceDayId: fx.otherDayId, standId: otherStand!.id, venueId: fx.otherVenueId, userId: fx.users[0]!, quantity: 1, status: 'waiting', currency: 'JPY', isDemo: false,
    });
    expect(await adminCancelRaceDay(db, fx.demoAdmin, { raceDayId: fx.otherDayId, confirmVenueName: 'Kyoto Racecourse', note: 'demo cancel' })).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });
  });
});

describe('P2-2: updateRaceDaySchedule respects active ballot windows', () => {
  it('returns LOTTERY_ACTIVE when moving cutoff before registration_closes_at or claim_ends_at', async () => {
    const now = await dbNow(db);
    await seedLottery(fx.dayIds[0], 'open', false);
    const tooEarlyOpen = new Date(now.getTime() + 9 * 86_400_000);
    expect(await updateRaceDaySchedule(db, fx.admin, {
      raceDayId: fx.dayIds[0], expectedVersion: 1, firstRaceAt: tooEarlyOpen, timeEstimated: false, dateStatus: 'confirmed', note: 'move earlier',
    })).toEqual({ ok: false, error: 'LOTTERY_ACTIVE' });

    const safeLater = new Date(now.getTime() + 25 * 86_400_000);
    expect((await updateRaceDaySchedule(db, fx.admin, {
      raceDayId: fx.dayIds[0], expectedVersion: 1, firstRaceAt: safeLater, timeEstimated: false, dateStatus: 'confirmed', note: 'move later',
    })).ok).toBe(true);

    await seedLottery(fx.dayIds[1], 'claim_window', false);
    const tooEarlyClaim = new Date(now.getTime() + 14 * 86_400_000);
    expect(await updateRaceDaySchedule(db, fx.admin, {
      raceDayId: fx.dayIds[1], expectedVersion: 1, firstRaceAt: tooEarlyClaim, timeEstimated: false, dateStatus: 'confirmed', note: 'cut claim window',
    })).toEqual({ ok: false, error: 'LOTTERY_ACTIVE' });
  });

  it('enforces exact salesCloseMinutes boundaries for scheduled, open, and claim_window ballots', async () => {
    const limits = await getLimits(db);
    const closeOffsetMs = limits.salesCloseMinutes * 60_000;

    for (const [idx, status] of [
      [0, 'scheduled'],
      [1, 'open'],
    ] as const) {
      const dayId = fx.dayIds[idx];
      await seedLottery(dayId, status, false);
      const [lot] = await db.select({ closes: lotteries.registrationClosesAt }).from(lotteries).where(eq(lotteries.raceDayId, dayId));
      const boundary = lot!.closes.getTime() + closeOffsetMs;
      expect(await updateRaceDaySchedule(db, fx.admin, {
        raceDayId: dayId, expectedVersion: 1, firstRaceAt: new Date(boundary), timeEstimated: false, dateStatus: 'confirmed', note: 'at boundary',
      })).toEqual({ ok: false, error: 'LOTTERY_ACTIVE' });
      expect((await updateRaceDaySchedule(db, fx.admin, {
        raceDayId: dayId, expectedVersion: 1, firstRaceAt: new Date(boundary + 1_000), timeEstimated: false, dateStatus: 'confirmed', note: 'past boundary',
      })).ok).toBe(true);
    }

    await db.insert(raceDayStands).values({
      raceDayId: fx.dayIds[2], standId: fx.finishStandId, venueId: fx.venueId, priceMinor: 10_000, currency: 'JPY',
    });
    await seedLottery(fx.dayIds[2], 'claim_window', false);
    const [claimLot] = await db.select({ claimEnds: lotteries.claimEndsAt }).from(lotteries).where(eq(lotteries.raceDayId, fx.dayIds[2]));
    const claimBoundary = claimLot!.claimEnds!.getTime() + closeOffsetMs;
    expect(await updateRaceDaySchedule(db, fx.admin, {
      raceDayId: fx.dayIds[2], expectedVersion: 1, firstRaceAt: new Date(claimBoundary - 1_000), timeEstimated: false, dateStatus: 'confirmed', note: 'before claim end',
    })).toEqual({ ok: false, error: 'LOTTERY_ACTIVE' });
    expect((await updateRaceDaySchedule(db, fx.admin, {
      raceDayId: fx.dayIds[2], expectedVersion: 1, firstRaceAt: new Date(claimBoundary), timeEstimated: false, dateStatus: 'confirmed', note: 'at claim end',
    })).ok).toBe(true);
  });
});

describe('P2-5: updateStandPrices isolates demo packages from real admins', () => {
  it('neither blocks ZERO_DISCOUNTED_PRICE nor leaks draft warnings from demo packages to real admins', async () => {
    await createOnSalePackage(db, fx.demoAdmin, fx, { slug: 'demo-deep-discount', discountBps: 5_000 });
    const draftDemo = await createPackage(db, fx.demoAdmin, {
      slug: 'demo-draft-secret', venueId: fx.venueId, nameEn: 'Demo Draft', nameJa: 'デモ', nameVi: 'Demo', discountBps: 5_000,
    });
    if (!draftDemo.ok) throw new Error('draft create failed');
    await setPackageDays(db, fx.demoAdmin, {
      packageId: draftDemo.value.id, expectedVersion: draftDemo.value.version, raceDayIds: [fx.dayIds[0], fx.dayIds[1]],
    });

    const realEdit = await updateStandPrices(db, fx.admin, {
      raceDayId: fx.dayIds[0], expectedVersion: 1, prices: [{ standId: fx.finishStandId, priceMinor: 1 }],
    });
    expect(realEdit).toEqual({ ok: true, value: { version: 2, changedCount: 1 } });

    expect(checkPackageDiscountFloor(
      [{ id: 1, slug: 'real-deep', status: 'on_sale', discount_bps: 5_000, is_demo: false }],
      [{ standId: fx.finishStandId, priceMinor: 1 }],
      new Set([fx.finishStandId]),
      true,
    )).toEqual({ blocked: true, warnings: [] });

    await db.update(raceDayStands).set({ priceMinor: 10_000 }).where(eq(raceDayStands.raceDayId, fx.dayIds[0]));
    await createOnSalePackage(db, fx.admin, fx, { slug: 'real-deep-discount', discountBps: 5_000 });
    const demoEdit = await updateStandPrices(db, fx.demoAdmin, {
      raceDayId: fx.dayIds[0], expectedVersion: 2, prices: [{ standId: fx.finishStandId, priceMinor: 1 }],
    });
    expect(demoEdit).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });
  });
});
