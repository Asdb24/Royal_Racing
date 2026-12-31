import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { packages, raceDayStands } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { updateStandPrices } from '@/modules/admin';
import { createLottery } from '@/modules/ballot';
import { runDemoReset } from '@/modules/demo';
import { enableDemoModeForTest } from '@/modules/demo/demo-test-fixtures';
import { changePackageStatus, createPackage, getAdminPackageDetail, getPackageDetail, listPackages, setPackageDays, updatePackage } from './index';

enableDemoModeForTest();
import { createOnSalePackage, dbNow, seedPackageWorld, TEST_PKG_BALLOT_SECRET, type PackageTestWorld } from './package-test-fixtures';

let db: Db;
let fx: PackageTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedPackageWorld(db);
});

async function testCrudAndGuards() {
  const c1 = await createPackage(db, fx.admin, { slug: 'spring-bundle', venueId: fx.venueId, nameEn: 'Spring Bundle', nameJa: '春パック', nameVi: 'Gói mùa xuân', discountBps: 1_000 });
  expect(c1.ok).toBe(true);
  if (!c1.ok) return;
  expect(await createPackage(db, fx.admin, { slug: 'spring-bundle', venueId: fx.venueId, nameEn: 'Dup', nameJa: 'Dup', nameVi: 'Dup', discountBps: 1_000 })).toEqual({ ok: false, error: 'SLUG_TAKEN' });
  const oneDay = await setPackageDays(db, fx.admin, { packageId: c1.value.id, expectedVersion: c1.value.version, raceDayIds: [fx.dayIds[0]] });
  expect(oneDay.ok).toBe(true);
  if (!oneDay.ok) return;
  expect(await changePackageStatus(db, fx.admin, { packageId: c1.value.id, from: 'draft', to: 'on_sale', expectedVersion: oneDay.value.version })).toEqual({ ok: false, error: 'MIN_DAYS_REQUIRED' });
  expect(await setPackageDays(db, fx.admin, { packageId: c1.value.id, expectedVersion: oneDay.value.version, raceDayIds: [fx.dayIds[0], fx.otherDayId] })).toEqual({ ok: false, error: 'VENUE_MISMATCH' });
  const daysOk = await setPackageDays(db, fx.admin, { packageId: c1.value.id, expectedVersion: oneDay.value.version, raceDayIds: [fx.dayIds[0], fx.dayIds[1]] });
  expect(daysOk.ok).toBe(true);
  if (!daysOk.ok) return;
  expect(await updatePackage(db, fx.admin, { packageId: c1.value.id, expectedVersion: daysOk.value.version, venueId: fx.otherVenueId })).toEqual({ ok: false, error: 'PACKAGE_HAS_DAYS' });
  expect(await updatePackage(db, fx.admin, { packageId: c1.value.id, expectedVersion: oneDay.value.version, nameEn: 'Stale' })).toEqual({ ok: false, error: 'STALE_VERSION' });
  const cleared = await setPackageDays(db, fx.admin, { packageId: c1.value.id, expectedVersion: daysOk.value.version, raceDayIds: [] });
  expect(cleared.ok).toBe(true);
  if (!cleared.ok) return;
  expect((await updatePackage(db, fx.admin, { packageId: c1.value.id, expectedVersion: cleared.value.version, venueId: fx.otherVenueId })).ok).toBe(true);
}

async function testLocksAndZeroDiscount() {
  const pkgId = await createOnSalePackage(db, fx.admin, fx, { slug: 'locked-pkg', discountBps: 2_000 });
  const detail = await getAdminPackageDetail(db, fx.admin, 'locked-pkg');
  if (!detail.ok || !detail.value) throw new Error('missing detail');
  expect(await updatePackage(db, fx.admin, { packageId: pkgId, expectedVersion: detail.value.version, discountBps: 1_000 })).toEqual({ ok: false, error: 'PACKAGE_LOCKED' });
  expect(await setPackageDays(db, fx.admin, { packageId: pkgId, expectedVersion: detail.value.version, raceDayIds: [fx.dayIds[0], fx.dayIds[2]] })).toEqual({ ok: false, error: 'PACKAGE_LOCKED' });
  const draftPkg = await createPackage(db, fx.admin, { slug: 'zero-check-pkg', venueId: fx.venueId, nameEn: 'Zero', nameJa: 'Zero', nameVi: 'Zero', discountBps: 5_000 });
  if (!draftPkg.ok) throw new Error('draft failed');
  const draftDays = await setPackageDays(db, fx.admin, { packageId: draftPkg.value.id, expectedVersion: draftPkg.value.version, raceDayIds: [fx.dayIds[0], fx.dayIds[1]] });
  if (!draftDays.ok) throw new Error('draftDays failed');
  expect(await updateStandPrices(db, fx.admin, { raceDayId: fx.dayIds[0], expectedVersion: 1, prices: [{ standId: fx.finishStandId, priceMinor: 1 }] })).toEqual({ ok: false, error: 'ZERO_DISCOUNTED_PRICE' });
  expect((await changePackageStatus(db, fx.admin, { packageId: pkgId, from: 'on_sale', to: 'cancelled', expectedVersion: detail.value.version })).ok).toBe(true);
  const warned = await updateStandPrices(db, fx.admin, { raceDayId: fx.dayIds[0], expectedVersion: 1, prices: [{ standId: fx.finishStandId, priceMinor: 1 }] });
  expect(warned.ok && warned.value.warnings?.some((w) => w.slug === 'zero-check-pkg')).toBe(true);
  expect(await changePackageStatus(db, fx.admin, { packageId: draftPkg.value.id, from: 'draft', to: 'on_sale', expectedVersion: draftDays.value.version })).toEqual({ ok: false, error: 'ZERO_DISCOUNTED_PRICE' });
  await db.update(raceDayStands).set({ priceMinor: 10_000 }).where(eq(raceDayStands.raceDayId, fx.dayIds[0]));
  const now = await dbNow(db);
  expect((await createLottery(db, fx.admin, { raceDayId: fx.dayIds[0], registrationOpensAt: new Date(now.getTime() - 60_000), registrationClosesAt: new Date(now.getTime() + 3_600_000) }, { masterSecret: TEST_PKG_BALLOT_SECRET })).ok).toBe(true);
  expect(await changePackageStatus(db, fx.admin, { packageId: draftPkg.value.id, from: 'draft', to: 'on_sale', expectedVersion: draftDays.value.version })).toEqual({ ok: false, error: 'BALLOT_ACTIVE' });
}

async function testLotteryBlockedByActivePackage() {
  await createOnSalePackage(db, fx.admin, fx, { slug: 'active-for-ballot' });
  const now = await dbNow(db);
  expect(await createLottery(db, fx.admin, { raceDayId: fx.dayIds[0], registrationOpensAt: new Date(now.getTime() - 60_000), registrationClosesAt: new Date(now.getTime() + 3_600_000) }, { masterSecret: TEST_PKG_BALLOT_SECRET })).toEqual({ ok: false, error: 'IN_ACTIVE_PACKAGE' });
}

async function testDemoIsolationAndReset() {
  const realPkgId = await createOnSalePackage(db, fx.admin, fx, { slug: 'real-bundle' });
  const demoPkgId = await createOnSalePackage(db, fx.demoAdmin, fx, { slug: 'demo-bundle' });
  expect((await listPackages(db)).map((p) => p.slug)).toEqual(['real-bundle']);
  expect((await listPackages(db, { viewerIsDemo: true })).map((p) => p.slug)).toEqual(['demo-bundle']);
  expect((await getPackageDetail(db, 'real-bundle'))?.id).toBe(realPkgId);
  expect(await getPackageDetail(db, 'demo-bundle')).toBeNull();
  expect(await changePackageStatus(db, fx.demoAdmin, { packageId: realPkgId, from: 'on_sale', to: 'closed', expectedVersion: 3 })).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });
  const reset = await runDemoReset(db, { demoMode: true, dataDir: 'data' });
  expect(reset.ok && reset.value.deletedDemoPackages === 1).toBe(true);
  const left = await db.select({ id: packages.id }).from(packages);
  expect(left.map((r) => r.id)).toEqual([realPkgId]);
  expect(left.map((r) => r.id)).not.toContain(demoPkgId);
}

async function testHiddenDraftAndInvalidTransitions() {
  const c = await createPackage(db, fx.admin, { slug: 'hidden-draft', venueId: fx.venueId, nameEn: 'Draft', nameJa: 'Draft', nameVi: 'Draft', discountBps: 500 });
  if (!c.ok) throw new Error('create failed');
  expect(await getPackageDetail(db, 'hidden-draft')).toBeNull();
  expect(await changePackageStatus(db, fx.admin, { packageId: c.value.id, from: 'draft', to: 'closed', expectedVersion: c.value.version })).toEqual({ ok: false, error: 'INVALID_STATUS' });
  const countRes = await db.execute(sql`SELECT count(*)::int AS c FROM packages`);
  expect((countRes as { rows: Array<{ c: number }> }).rows[0]).toMatchObject({ c: 1 });
}

describe('packages admin CRUD and guards', () => {
  it('handles create, slug uniqueness, venue mismatch, min days, and PACKAGE_HAS_DAYS', testCrudAndGuards);
  it('locks discount/days on_sale, blocks ZERO_DISCOUNTED_PRICE, and enforces ballot lock', testLocksAndZeroDiscount);
  it('rejects createLottery with IN_ACTIVE_PACKAGE when race day belongs to on_sale package', testLotteryBlockedByActivePackage);
  it('isolates demo packages from real ones and cleans demo packages on reset', testDemoIsolationAndReset);
  it('hides draft packages and blocks invalid status transitions', testHiddenDraftAndInvalidTransitions);
});
