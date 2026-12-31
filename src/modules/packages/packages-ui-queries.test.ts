import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { lotteries, packages, raceDayStands } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { holdSeats } from '@/modules/booking';
import { enableDemoModeForTest } from '@/modules/demo/demo-test-fixtures';
import {
  changePackageStatus,
  getAdminPackageDetail,
  getPackageDetail,
  getPackageStandSeats,
  listAdminPackages,
  listPackages,
  listPackagesForRaceDay,
} from './index';
import {
  createOnSalePackage,
  dbNow,
  seedPackageWorld,
  type PackageTestWorld,
} from './package-test-fixtures';

let db: Db;
let fx: PackageTestWorld;
enableDemoModeForTest();

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedPackageWorld(db);
});

async function testBlockedAndHeldDayIds() {
  const pkgId = await createOnSalePackage(db, fx.admin, fx, { slug: 'blocked-days-pkg', discountBps: 1_500 });
  const otherSeat = fx.finishSeats[0]!;
  const mySeat = fx.finishSeats[1]!;

  const otherHold = await holdSeats(db, {
    userId: fx.users[0]!, raceDayId: fx.dayIds[1], seatIds: [otherSeat], locale: 'en',
  });
  expect(otherHold.ok).toBe(true);

  const myPartialHold = await holdSeats(db, {
    userId: fx.users[1]!, raceDayId: fx.dayIds[0], seatIds: [mySeat], locale: 'en',
  });
  expect(myPartialHold.ok).toBe(true);

  const seats = await getPackageStandSeats(db, {
    packageId: pkgId, standCode: 'finish', viewerId: fx.users[1]!, viewerIsDemo: false,
  });
  const rowOther = seats.find((s) => s.seatId === otherSeat);
  const rowMine = seats.find((s) => s.seatId === mySeat);
  const rowFree = seats.find((s) => s.seatId === fx.finishSeats[2]!);

  expect(rowOther?.state).toBe('unavailable');
  expect(rowOther?.blockedRaceDayIds).toEqual([fx.dayIds[1]]);
  expect(rowOther?.heldByViewerRaceDayIds).toEqual([]);

  expect(rowMine?.state).toBe('unavailable');
  expect(rowMine?.blockedRaceDayIds).toEqual([]);
  expect(rowMine?.heldByViewerRaceDayIds).toEqual([fx.dayIds[0]]);

  expect(rowFree?.state).toBe('free');
  expect(rowFree?.blockedRaceDayIds).toEqual([]);
  expect(rowFree?.heldByViewerRaceDayIds).toEqual([]);
}

async function testRaceDayBundleBannerListing() {
  await createOnSalePackage(db, fx.admin, fx, { slug: 'real-day-pkg', discountBps: 1_500 });
  await createOnSalePackage(db, fx.demoAdmin, fx, { slug: 'demo-day-pkg', discountBps: 2_000 });

  const realList = await listPackagesForRaceDay(db, fx.dayIds[0], { viewerIsDemo: false });
  expect(realList).toHaveLength(1);
  const real = realList[0]!;
  expect(real.slug).toBe('real-day-pkg');
  expect(real.days.map((d) => d.raceDayId)).toEqual([fx.dayIds[0], fx.dayIds[1]]);
  // Main stand: 6000 + 7000 = 13000; 15% off -> 5100 + 5950 = 11050 (savings 1950)
  expect(real.minOriginalMinor).toBe(13_000);
  expect(real.minDiscountedMinor).toBe(11_050);
  expect(real.maxSavingsMinor).toBe(1_950);

  const demoList = await listPackagesForRaceDay(db, fx.dayIds[0], { viewerIsDemo: true });
  expect(demoList.map((p) => p.slug)).toEqual(['demo-day-pkg']);
}

async function testDemoAdminReadOnlyRealBundles() {
  const realPkgId = await createOnSalePackage(db, fx.admin, fx, { slug: 'real-ro-pkg', discountBps: 1_000 });
  const demoPkgId = await createOnSalePackage(db, fx.demoAdmin, fx, { slug: 'demo-rw-pkg', discountBps: 1_000 });

  const demoList = await listAdminPackages(db, fx.demoAdmin);
  expect(demoList.ok).toBe(true);
  if (demoList.ok) {
    expect(demoList.value.map((p) => p.slug).sort()).toEqual(['demo-rw-pkg', 'real-ro-pkg']);
  }

  const realList = await listAdminPackages(db, fx.admin);
  expect(realList.ok).toBe(true);
  if (realList.ok) {
    expect(realList.value.map((p) => p.slug)).toEqual(['real-ro-pkg']);
  }

  const demoReadsReal = await getAdminPackageDetail(db, fx.demoAdmin, 'real-ro-pkg');
  expect(demoReadsReal.ok && demoReadsReal.value?.id === realPkgId && demoReadsReal.value.isDemo === false).toBe(true);

  const realReadsDemo = await getAdminPackageDetail(db, fx.admin, 'demo-rw-pkg');
  expect(realReadsDemo.ok && realReadsDemo.value === null).toBe(true);

  expect(await changePackageStatus(db, fx.demoAdmin, {
    packageId: realPkgId, from: 'on_sale', to: 'closed', expectedVersion: 3,
  })).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });

  expect((await changePackageStatus(db, fx.demoAdmin, {
    packageId: demoPkgId, from: 'on_sale', to: 'closed', expectedVersion: 3,
  })).ok).toBe(true);
}

async function insertLotteryRow(
  status: 'scheduled' | 'open' | 'claim_window' | 'completed' | 'cancelled',
  claimEndsOffsetMs: number | null,
) {
  const now = await dbNow(db);
  const revealed = status === 'claim_window' || status === 'completed';
  const hex64 = 'a'.repeat(64);
  await db.delete(lotteries).where(eq(lotteries.raceDayId, fx.dayIds[0]));
  await db.insert(lotteries).values({
    raceDayId: fx.dayIds[0],
    status,
    registrationOpensAt: new Date(now.getTime() + 86_400_000),
    registrationClosesAt: new Date(now.getTime() + 5 * 86_400_000),
    claimEndsAt: claimEndsOffsetMs === null ? null : new Date(now.getTime() + claimEndsOffsetMs),
    seedCommitment: hex64,
    seedSecretCiphertext: `v1:${'0'.repeat(24)}:${'1'.repeat(32)}:${'2'.repeat(128)}`,
    seedRevealed: revealed ? hex64 : null,
    entriesDigest: revealed ? hex64 : null,
    standCapacities: revealed ? {} : null,
    drawnAt: revealed ? now : null,
    isDemo: false,
  });
}

async function expectDemoVisibility(slug: string, visible: boolean) {
  const list = await listPackages(db, { viewerIsDemo: true });
  const dayList = await listPackagesForRaceDay(db, fx.dayIds[0], { viewerIsDemo: true });
  const detail = await getPackageDetail(db, slug, { viewerIsDemo: true });
  expect(list.some((p) => p.slug === slug)).toBe(visible);
  expect(dayList.some((p) => p.slug === slug)).toBe(visible);
  expect(detail !== null).toBe(visible);
}

async function testDemoHiddenWhenBallotActive() {
  await createOnSalePackage(db, fx.admin, fx, { slug: 'real-b8-ballot', discountBps: 1_500 });
  await createOnSalePackage(db, fx.demoAdmin, fx, { slug: 'demo-b8-ballot', discountBps: 1_500 });

  for (const [status, offset] of [
    ['scheduled', null],
    ['open', null],
    ['claim_window', 3_600_000],
  ] as const) {
    await insertLotteryRow(status, offset);
    await expectDemoVisibility('demo-b8-ballot', false);
    expect((await listPackages(db, { viewerIsDemo: false })).map((p) => p.slug)).toEqual(['real-b8-ballot']);
    expect((await listPackagesForRaceDay(db, fx.dayIds[0], { viewerIsDemo: false })).map((p) => p.slug)).toEqual(['real-b8-ballot']);
    expect(await getPackageDetail(db, 'real-b8-ballot', { viewerIsDemo: false })).not.toBeNull();
  }

  for (const [status, offset] of [
    ['completed', null],
    ['cancelled', null],
    ['claim_window', -60_000],
  ] as const) {
    await insertLotteryRow(status, offset);
    await expectDemoVisibility('demo-b8-ballot', true);
  }
}

async function testDemoHiddenWhenDiscountedPriceZero() {
  await createOnSalePackage(db, fx.admin, fx, { slug: 'real-b8-price', discountBps: 5_000 });
  await createOnSalePackage(db, fx.demoAdmin, fx, { slug: 'demo-b8-price', discountBps: 5_000 });

  await db
    .update(raceDayStands)
    .set({ priceMinor: 1 })
    .where(and(eq(raceDayStands.raceDayId, fx.dayIds[0]), eq(raceDayStands.standId, fx.finishStandId)));

  await expectDemoVisibility('demo-b8-price', false);
  expect((await listPackages(db, { viewerIsDemo: false })).map((p) => p.slug)).toEqual(['real-b8-price']);
  expect((await listPackagesForRaceDay(db, fx.dayIds[0], { viewerIsDemo: false })).map((p) => p.slug)).toEqual(['real-b8-price']);
  expect(await getPackageDetail(db, 'real-b8-price', { viewerIsDemo: false })).not.toBeNull();
}

async function testDemoHiddenWhenNoCommonReservedStand() {
  await createOnSalePackage(db, fx.admin, fx, { slug: 'real-b8-no-common', discountBps: 1_500 });
  await createOnSalePackage(db, fx.demoAdmin, fx, { slug: 'demo-b8-no-common', discountBps: 1_500 });

  await db
    .delete(raceDayStands)
    .where(and(eq(raceDayStands.raceDayId, fx.dayIds[0]), eq(raceDayStands.standId, fx.mainStandId)));
  await db
    .delete(raceDayStands)
    .where(and(eq(raceDayStands.raceDayId, fx.dayIds[1]), eq(raceDayStands.standId, fx.finishStandId)));

  await expectDemoVisibility('demo-b8-no-common', false);
  expect((await listPackages(db, { viewerIsDemo: false })).map((p) => p.slug)).toEqual(['real-b8-no-common']);
  expect((await listPackagesForRaceDay(db, fx.dayIds[0], { viewerIsDemo: false })).map((p) => p.slug)).toEqual(['real-b8-no-common']);
  expect(await getPackageDetail(db, 'real-b8-no-common', { viewerIsDemo: false })).not.toBeNull();
}

async function testZeroDayDetailFiltering() {
  for (const [slug, status, isDemo] of [
    ['real-empty-on-sale', 'on_sale', false],
    ['demo-empty-on-sale', 'on_sale', true],
    ['real-empty-closed', 'closed', false],
    ['demo-empty-closed', 'closed', true],
  ] as const) {
    await db.insert(packages).values({
      slug,
      venueId: fx.venueId,
      nameEn: slug,
      nameJa: slug,
      nameVi: slug,
      descriptionEn: '',
      descriptionJa: '',
      descriptionVi: '',
      status,
      discountBps: 1_000,
      version: 1,
      isDemo,
    });
  }

  expect(await getPackageDetail(db, 'real-empty-on-sale', { viewerIsDemo: false })).toBeNull();
  expect(await getPackageDetail(db, 'demo-empty-on-sale', { viewerIsDemo: true })).toBeNull();

  const realClosed = await getPackageDetail(db, 'real-empty-closed', { viewerIsDemo: false });
  expect(realClosed?.status).toBe('closed');
  expect(realClosed?.days).toEqual([]);

  const demoClosed = await getPackageDetail(db, 'demo-empty-closed', { viewerIsDemo: true });
  expect(demoClosed?.status).toBe('closed');
  expect(demoClosed?.days).toEqual([]);
}

describe('packages UI read-only queries', () => {
  it('returns blockedRaceDayIds and heldByViewerRaceDayIds per seat', testBlockedAndHeldDayIds);
  it('lists on_sale bundles for a race day with savings and demo isolation', testRaceDayBundleBannerListing);
  it('lets demo admin read real bundles while keeping real mutations DEMO_READ_ONLY', testDemoAdminReadOnlyRealBundles);
  it('hides stale demo bundles when a real admin adds an active ballot and shows real bundles unchanged', testDemoHiddenWhenBallotActive);
  it('hides stale demo bundles when discounted price drops to zero or below and shows real bundles unchanged', testDemoHiddenWhenDiscountedPriceZero);
  it('hides stale demo bundles when no reserved stand remains shared across all days and shows real bundles unchanged', testDemoHiddenWhenNoCommonReservedStand);
  it('returns null from getPackageDetail for on_sale bundles with zero days while keeping closed bundles', testZeroDayDetailFiltering);
});
