import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { createTestDb } from '@/db/testing';
import { holdSeats } from '@/modules/booking';
import {
  changePackageStatus,
  getAdminPackageDetail,
  getPackageStandSeats,
  listAdminPackages,
  listPackagesForRaceDay,
} from './index';
import {
  createOnSalePackage,
  seedPackageWorld,
  type PackageTestWorld,
} from './package-test-fixtures';

let db: Db;
let fx: PackageTestWorld;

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

describe('packages UI read-only queries', () => {
  it('returns blockedRaceDayIds and heldByViewerRaceDayIds per seat', testBlockedAndHeldDayIds);
  it('lists on_sale bundles for a race day with savings and demo isolation', testRaceDayBundleBannerListing);
  it('lets demo admin read real bundles while keeping real mutations DEMO_READ_ONLY', testDemoAdminReadOnlyRealBundles);
});
