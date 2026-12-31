import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { auditLogs, packageRaceDays, packages, raceDays } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { adminCancelRaceDay } from '@/modules/admin/orders/cancel-race-day';
import { createLottery } from '@/modules/ballot';
import { cancelRaceDay, reconcileCancelledRaceDay } from '@/modules/payments';
import { listPackages, listPackagesForRaceDay } from './index';
import {
  createOnSalePackage,
  dbNow,
  seedPackageWorld,
  TEST_PKG_BALLOT_SECRET,
  type PackageTestWorld,
} from './package-test-fixtures';

let db: Db;
let fx: PackageTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedPackageWorld(db);
});

async function readPkg(id: number) {
  const [row] = await db.select({ status: packages.status, version: packages.version }).from(packages).where(eq(packages.id, id));
  return row!;
}

async function seedNonOnSalePackage(slug: string, status: 'draft' | 'closed' | 'cancelled', version: number): Promise<number> {
  const [row] = await db.insert(packages).values({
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
    version,
    isDemo: false,
  }).returning({ id: packages.id });
  await db.insert(packageRaceDays).values([
    { packageId: row!.id, raceDayId: fx.dayIds[0], venueId: fx.venueId, dayOrder: 1 },
    { packageId: row!.id, raceDayId: fx.dayIds[1], venueId: fx.venueId, dayOrder: 2 },
  ]);
  return row!.id;
}

async function testAdminCancelClosesOnlyOnSale() {
  const onSaleId = await createOnSalePackage(db, fx.admin, fx, { slug: 'cancel-only-on-sale-admin' });
  const draftId = await seedNonOnSalePackage('cancel-skip-draft-admin', 'draft', 2);
  const closedId = await seedNonOnSalePackage('cancel-skip-closed-admin', 'closed', 4);
  const cancelledId = await seedNonOnSalePackage('cancel-skip-cancelled-admin', 'cancelled', 5);
  const beforeOnSale = await readPkg(onSaleId);

  const res = await adminCancelRaceDay(db, fx.admin, {
    raceDayId: fx.dayIds[0], confirmVenueName: 'Tokyo Racecourse', note: 'Typhoon',
  });
  expect(res.ok).toBe(true);
  expect(await readPkg(onSaleId)).toEqual({ status: 'closed', version: beforeOnSale.version + 1 });
  expect(await readPkg(draftId)).toEqual({ status: 'draft', version: 2 });
  expect(await readPkg(closedId)).toEqual({ status: 'closed', version: 4 });
  expect(await readPkg(cancelledId)).toEqual({ status: 'cancelled', version: 5 });

  const [audit] = await db.select().from(auditLogs).where(eq(auditLogs.action, 'race_day.cancel_start'));
  expect((audit?.after as { closedPackageIds?: number[] }).closedPackageIds).toEqual([onSaleId]);
}

async function testPaymentsCancelClosesOnlyOnSale() {
  const onSaleId = await createOnSalePackage(db, fx.admin, fx, { slug: 'cancel-only-on-sale-pay' });
  const draftId = await seedNonOnSalePackage('cancel-skip-draft-pay', 'draft', 2);
  const closedId = await seedNonOnSalePackage('cancel-skip-closed-pay', 'closed', 4);
  const cancelledId = await seedNonOnSalePackage('cancel-skip-cancelled-pay', 'cancelled', 5);
  const beforeOnSale = await readPkg(onSaleId);

  const res = await cancelRaceDay(db, fx.admin, { raceDayId: fx.dayIds[0], note: 'Weather' });
  expect(res.ok).toBe(true);
  expect(await readPkg(onSaleId)).toEqual({ status: 'closed', version: beforeOnSale.version + 1 });
  expect(await readPkg(draftId)).toEqual({ status: 'draft', version: 2 });
  expect(await readPkg(closedId)).toEqual({ status: 'closed', version: 4 });
  expect(await readPkg(cancelledId)).toEqual({ status: 'cancelled', version: 5 });
}

describe('P2-3: cancelling a race day closes on_sale packages and hides stale listings', () => {
  it('closes on_sale package via adminCancelRaceDay, increments version once, logs audit, and unblocks createLottery on surviving day', async () => {
    const pkgId = await createOnSalePackage(db, fx.admin, fx, { slug: 'cancel-via-admin' });
    const before = await readPkg(pkgId);

    const res = await adminCancelRaceDay(db, fx.admin, {
      raceDayId: fx.dayIds[0], confirmVenueName: 'Tokyo Racecourse', note: 'Typhoon',
    });
    expect(res.ok).toBe(true);
    expect(await readPkg(pkgId)).toEqual({ status: 'closed', version: before.version + 1 });

    const [audit] = await db.select().from(auditLogs).where(eq(auditLogs.action, 'race_day.cancel_start'));
    expect((audit?.after as { closedPackageIds?: number[] }).closedPackageIds).toEqual([pkgId]);

    // Idempotent retry
    const retry = await adminCancelRaceDay(db, fx.admin, {
      raceDayId: fx.dayIds[0], confirmVenueName: 'Tokyo Racecourse', note: 'Retry',
    });
    expect(retry.ok).toBe(true);
    expect(await readPkg(pkgId)).toEqual({ status: 'closed', version: before.version + 1 });

    const now = await dbNow(db);
    const ballot = await createLottery(db, fx.admin, {
      raceDayId: fx.dayIds[1],
      registrationOpensAt: new Date(now.getTime() + 86_400_000),
      registrationClosesAt: new Date(now.getTime() + 5 * 86_400_000),
    }, { masterSecret: TEST_PKG_BALLOT_SECRET });
    expect(ballot.ok).toBe(true);
  });

  it('closes on_sale package via cancelRaceDay and reconcileCancelledRaceDay idempotently', async () => {
    const pkg1 = await createOnSalePackage(db, fx.admin, fx, { slug: 'cancel-via-payments' });
    const before1 = await readPkg(pkg1);

    const direct = await cancelRaceDay(db, fx.admin, { raceDayId: fx.dayIds[0], note: 'Weather' });
    expect(direct.ok).toBe(true);
    expect(await readPkg(pkg1)).toEqual({ status: 'closed', version: before1.version + 1 });

    const directRetry = await cancelRaceDay(db, fx.admin, { raceDayId: fx.dayIds[0], note: 'Retry' });
    expect(directRetry.ok).toBe(true);
    expect(await readPkg(pkg1)).toEqual({ status: 'closed', version: before1.version + 1 });

    // Crash recovery path: day already cancelled while a package is still on_sale
    await db.update(packages).set({ status: 'on_sale' }).where(eq(packages.id, pkg1));
    const beforeReconcile = await readPkg(pkg1);
    const rec = await reconcileCancelledRaceDay(db, { raceDayId: fx.dayIds[0], note: 'Crash recovery' });
    expect(rec.ok).toBe(true);
    expect(await readPkg(pkg1)).toEqual({ status: 'closed', version: beforeReconcile.version + 1 });
  });

  it('closes only on_sale packages via adminCancelRaceDay and leaves draft, closed, and cancelled unchanged', testAdminCancelClosesOnlyOnSale);
  it('closes only on_sale packages via cancelRaceDay and leaves draft, closed, and cancelled unchanged', testPaymentsCancelClosesOnlyOnSale);

  it('hides packages with any non-on_sale day in listPackages and listPackagesForRaceDay', async () => {
    await createOnSalePackage(db, fx.admin, fx, { slug: 'public-bundle' });
    expect((await listPackages(db)).map((p) => p.slug)).toEqual(['public-bundle']);
    expect((await listPackagesForRaceDay(db, fx.dayIds[0])).map((p) => p.slug)).toEqual(['public-bundle']);

    await db.update(raceDays).set({ status: 'closed' }).where(eq(raceDays.id, fx.dayIds[1]));

    expect(await listPackages(db)).toEqual([]);
    expect((await listPackages(db, { includeDraft: true })).map((p) => p.slug)).toEqual(['public-bundle']);
    expect(await listPackagesForRaceDay(db, fx.dayIds[0])).toEqual([]);
  });
});
