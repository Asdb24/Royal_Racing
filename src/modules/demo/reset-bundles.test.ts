import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orders, packages, raceAlerts, raceDays, raceDayStands, waitlistEntries } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { subscribeRaceAlert } from '@/modules/alerts';
import { holdPackageSeats } from '@/modules/booking';
import { createPackage, setPackageDays } from '@/modules/packages';
import { createOnSalePackage, dbNow, seedPackageWorld, type PackageTestWorld } from '@/modules/packages/package-test-fixtures';
import { runDemoReset } from './reset';
import { restoreDemoBaseline } from './reset-restore';
import { enableDemoModeForTest } from './demo-test-fixtures';

enableDemoModeForTest();

let db: Db;
let fx: PackageTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedPackageWorld(db);
});

async function holdBundle(userId: string, packageId: number): Promise<number> {
  const held = await holdPackageSeats(db, { userId, packageId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  if (!held.ok) throw new Error(`hold failed: ${held.error.code}`);
  return held.value.orderId;
}

async function pricesOf(raceDayId: number): Promise<number[]> {
  const rows = await db.select({ price: raceDayStands.priceMinor }).from(raceDayStands)
    .where(eq(raceDayStands.raceDayId, raceDayId)).orderBy(raceDayStands.id);
  return rows.map((r) => r.price);
}

describe('demo reset and bundles', () => {
  it('leaves every day of a sold bundle as it is, not only the first', async () => {
    const packageId = await createOnSalePackage(db, fx.admin, fx, { slug: 'real-bundle' });
    const orderId = await holdBundle(fx.users[0]!, packageId);
    await db.update(orders).set({ status: 'paid' }).where(eq(orders.id, orderId));
    await db.update(raceDays).set({ status: 'closed', gateOpen: true }).where(eq(raceDays.id, fx.dayIds[1]));

    await restoreDemoBaseline(db, null);

    const [secondDay] = await db.select().from(raceDays).where(eq(raceDays.id, fx.dayIds[1]));
    expect(secondDay).toMatchObject({ status: 'closed', gateOpen: true });
    expect(await pricesOf(fx.dayIds[1])).toEqual([12_000, 7_000, 2_500]);
  });

  it('keeps a demo bundle and the reminders of a visitor who is paying, and removes them the next night', async () => {
    const packageId = await createOnSalePackage(db, fx.demoAdmin, fx, { slug: 'demo-bundle' });
    const orderId = await holdBundle(fx.demoUser, packageId);
    const subscribed = await subscribeRaceAlert(db, {
      userId: fx.demoUser,
      target: { kind: 'race_day', raceDayId: fx.dayIds[0] },
      flags: { notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false },
    });
    expect(subscribed.ok).toBe(true);

    const first = await runDemoReset(db, { demoMode: true, dataDir: null });
    expect(first).toMatchObject({ ok: true, value: { deletedOrders: 0, deletedDemoPackages: 0, deletedDemoRaceAlerts: 0 } });

    await db.update(orders).set({ expiresAt: new Date((await dbNow(db)).getTime() - 60_000) }).where(eq(orders.id, orderId));
    const second = await runDemoReset(db, { demoMode: true, dataDir: null });
    expect(second).toMatchObject({ ok: true, value: { deletedOrders: 1, deletedDemoPackages: 1, deletedDemoRaceAlerts: 1 } });
    expect(await db.select().from(packages)).toHaveLength(0);
    expect(await db.select().from(raceAlerts)).toHaveLength(0);
  });
});

describe('demo reset real activity protection', () => {
  it('protects race days referenced by real unbought on_sale or draft packages', async () => {
    await createOnSalePackage(db, fx.admin, fx, { slug: 'unbought-on-sale', raceDayIds: [fx.dayIds[0], fx.dayIds[1]] });
    await db.update(raceDays).set({ status: 'closed', gateOpen: true }).where(eq(raceDays.id, fx.dayIds[0]));

    const draft = await createPackage(db, fx.admin, {
      slug: 'unbought-draft', venueId: fx.venueId, nameEn: 'Draft Bundle', nameJa: '下書き', nameVi: 'Nháp', discountBps: 1_000,
    });
    if (!draft.ok) throw new Error('draft create failed');
    const withDay = await setPackageDays(db, fx.admin, {
      packageId: draft.value.id, expectedVersion: draft.value.version, raceDayIds: [fx.dayIds[2]],
    });
    if (!withDay.ok) throw new Error('draft set days failed');
    await db.insert(raceDayStands).values({
      raceDayId: fx.dayIds[2], standId: fx.finishStandId, venueId: fx.venueId, priceMinor: 11_000, currency: 'JPY',
    });
    await db.update(raceDays).set({ status: 'closed', gateOpen: true }).where(eq(raceDays.id, fx.dayIds[2]));

    await restoreDemoBaseline(db, null);

    const [d0] = await db.select().from(raceDays).where(eq(raceDays.id, fx.dayIds[0]));
    const [d2] = await db.select().from(raceDays).where(eq(raceDays.id, fx.dayIds[2]));
    expect(d0).toMatchObject({ status: 'closed', gateOpen: true });
    expect(d2).toMatchObject({ status: 'closed', gateOpen: true });
  });

  it('protects race days with real waiting or offered waitlist entries', async () => {
    const offerExpiresAt = new Date((await dbNow(db)).getTime() + 600_000);
    await db.insert(waitlistEntries).values([
      { raceDayId: fx.dayIds[0], standId: fx.finishStandId, venueId: fx.venueId, userId: fx.users[0]!, quantity: 1, status: 'waiting', currency: 'JPY', isDemo: false },
      { raceDayId: fx.dayIds[1], standId: fx.finishStandId, venueId: fx.venueId, userId: fx.users[1]!, quantity: 1, status: 'offered', offeredPriceMinor: 12_000, offerExpiresAt, currency: 'JPY', isDemo: false },
    ]);
    await db.update(raceDays).set({ status: 'closed', gateOpen: true }).where(eq(raceDays.id, fx.dayIds[0]));
    await db.update(raceDays).set({ status: 'closed', gateOpen: true }).where(eq(raceDays.id, fx.dayIds[1]));

    await restoreDemoBaseline(db, null);

    const [d0] = await db.select().from(raceDays).where(eq(raceDays.id, fx.dayIds[0]));
    const [d1] = await db.select().from(raceDays).where(eq(raceDays.id, fx.dayIds[1]));
    expect(d0).toMatchObject({ status: 'closed', gateOpen: true });
    expect(d1).toMatchObject({ status: 'closed', gateOpen: true });
  });

  it('leaves the sale status of a day real visitors wait for, and restores the rest once it is on sale', async () => {
    const sub = await subscribeRaceAlert(db, {
      userId: fx.users[0]!,
      target: { kind: 'race_day', raceDayId: fx.dayIds[0] },
      flags: { notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false },
    });
    expect(sub.ok).toBe(true);
    const readDay = async () => (await db.select().from(raceDays).where(eq(raceDays.id, fx.dayIds[0])))[0];

    for (const status of ['draft', 'closed', 'cancelled', 'finished'] as const) {
      await db.update(raceDays).set({ status, gateOpen: false }).where(eq(raceDays.id, fx.dayIds[0]));
      await restoreDemoBaseline(db, null);
      expect((await readDay())!.status, 'opening it silently would use up the reminder').toBe(status);
    }

    await db.update(raceDays).set({ status: 'on_sale', gateOpen: true }).where(eq(raceDays.id, fx.dayIds[0]));
    await restoreDemoBaseline(db, null);
    expect(await readDay()).toMatchObject({ status: 'on_sale', gateOpen: false });

    await db.delete(raceAlerts);
    await db.update(raceDays).set({ status: 'closed' }).where(eq(raceDays.id, fx.dayIds[0]));
    await restoreDemoBaseline(db, null);
    expect(await readDay()).toMatchObject({ status: 'on_sale' });
  });
});

describe('demo reset real activity negative cases', () => {
  it('restores closed days when only cancelled real packages, inactive real waitlist entries, or demo records exist', async () => {
    await db.insert(raceDayStands).values({
      raceDayId: fx.dayIds[2], standId: fx.finishStandId, venueId: fx.venueId, priceMinor: 11_000, currency: 'JPY',
    });
    await db.update(raceDays).set({ status: 'on_sale' }).where(eq(raceDays.id, fx.dayIds[2]));
    const cancelledPkgId = await createOnSalePackage(db, fx.admin, fx, {
      slug: 'cancelled-real-bundle',
      raceDayIds: [fx.dayIds[0], fx.dayIds[1]],
    });
    await db.update(packages).set({ status: 'cancelled' }).where(eq(packages.id, cancelledPkgId));

    await createOnSalePackage(db, fx.demoAdmin, fx, {
      slug: 'demo-active-bundle',
      raceDayIds: [fx.dayIds[2], fx.dayIds[0]],
    });

    const resolvedAt = await dbNow(db);
    const [demoOrder] = await db.insert(orders).values({
      code: 'RR23456789', userId: fx.demoUser, raceDayId: fx.dayIds[2], status: 'expired',
      currency: 'JPY', totalMinor: 11_000, locale: 'en', expiresAt: resolvedAt, isDemo: true,
    }).returning({ id: orders.id });
    await db.insert(waitlistEntries).values([
      { raceDayId: fx.dayIds[1], standId: fx.finishStandId, venueId: fx.venueId, userId: fx.users[0]!, quantity: 1, status: 'cancelled', resolvedAt, currency: 'JPY', isDemo: false },
      { raceDayId: fx.dayIds[1], standId: fx.finishStandId, venueId: fx.venueId, userId: fx.users[1]!, quantity: 1, status: 'expired', resolvedAt, currency: 'JPY', isDemo: false },
      { raceDayId: fx.dayIds[1], standId: fx.finishStandId, venueId: fx.venueId, userId: fx.users[2]!, quantity: 1, status: 'claimed', offeredPriceMinor: 12_000, offerExpiresAt: resolvedAt, orderId: demoOrder!.id, resolvedAt, currency: 'JPY', isDemo: false },
      { raceDayId: fx.dayIds[2], standId: fx.finishStandId, venueId: fx.venueId, userId: fx.demoUser, quantity: 1, status: 'waiting', currency: 'JPY', isDemo: true },
    ]);

    for (const dayId of [fx.dayIds[0], fx.dayIds[1], fx.dayIds[2]]) {
      await db.update(raceDays).set({ status: 'closed', gateOpen: true }).where(eq(raceDays.id, dayId));
    }

    await restoreDemoBaseline(db, null);

    for (const dayId of [fx.dayIds[0], fx.dayIds[1], fx.dayIds[2]]) {
      const [day] = await db.select().from(raceDays).where(eq(raceDays.id, dayId));
      expect(day).toMatchObject({ status: 'on_sale', gateOpen: false });
    }
  });
});
