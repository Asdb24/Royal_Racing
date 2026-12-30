import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { lockAndVerifyActor, requireActor } from '@/modules/access';
import { getLimits, isBallotBlockingRegularSale, lockLotteriesForShare } from '@/modules/booking';
import { checkDemoAdminAction } from '@/modules/demo';
import type { Result, Viewer } from '@/modules/identity';
import { closePendingBundleOrders } from '@/modules/payments/cancel-race-day-pending';
import { loadAdminPackageRowById } from './admin-queries';
import {
  lockDaysWithMetaForShare,
  lockPackageForUpdate,
  lockReservedDayStandsForShare,
  MAX_PACKAGE_LOCK_RETRIES,
  PackageRetryError,
  PackageRollbackError,
  preReadPackageDayIds,
  recordPackageAudit,
  sameSortedIds,
} from './admin-shared';
import { validatePackageStandPrices } from './pricing';
import {
  ALLOWED_PACKAGE_TRANSITIONS,
  type ChangePackageStatusInput,
  type PackageAdminError,
  type PackageAdminRow,
} from './types';

async function readClock(tdb: Db): Promise<Date> {
  const [row] = await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`);
  return new Date(row!.now);
}

async function assertPackagePublishable(
  tdb: Db,
  dayIds: readonly number[],
  lockedDays: Map<number, { id: number; venueId: number; status: string; firstRaceAt: Date }>,
  lotteries: Awaited<ReturnType<typeof lockLotteriesForShare>>,
  standRows: ReadonlyArray<{ raceDayId: number; standId: number; priceMinor: number }>,
  discountBps: number,
): Promise<void> {
  if (dayIds.length < 2) throw new PackageRollbackError('MIN_DAYS_REQUIRED');
  const now = await readClock(tdb);
  const limits = await getLimits(tdb);
  for (const dayId of dayIds) {
    const day = lockedDays.get(dayId);
    if (!day || day.status !== 'on_sale') throw new PackageRollbackError('DAYS_NOT_READY');
    const cutoffMs = day.firstRaceAt.getTime() - limits.salesCloseMinutes * 60_000;
    if (cutoffMs <= now.getTime()) throw new PackageRollbackError('DAYS_NOT_READY');
  }
  for (const lottery of lotteries) {
    if (isBallotBlockingRegularSale(lottery, now) || (lottery.status !== 'completed' && lottery.status !== 'cancelled')) {
      throw new PackageRollbackError('BALLOT_ACTIVE');
    }
  }
  const byDay = dayIds.map((dayId) =>
    standRows.filter((s) => s.raceDayId === dayId).map((s) => ({ standId: s.standId, priceMinor: s.priceMinor })),
  );
  const priceCheck = validatePackageStandPrices(byDay, discountBps);
  if (!priceCheck.ok) throw new PackageRollbackError(priceCheck.error);
}

async function runChangeStatusAttempt(
  tdb: Db,
  actor: Viewer | null,
  input: ChangePackageStatusInput,
  preDayIds: number[],
): Promise<void> {
  // Canonical order: 1. race_days -> 2. packages -> 3. lotteries -> 4. race_day_stands -> 5. users
  const lockedDays = await lockDaysWithMetaForShare(tdb, preDayIds);
  const pkg = await lockPackageForUpdate(tdb, input.packageId);
  const lotteries = await lockLotteriesForShare(tdb, preDayIds);
  const standRows = await lockReservedDayStandsForShare(tdb, preDayIds);
  const auth = await lockAndVerifyActor(tdb, actor, 'admin');
  if (!auth.ok) throw new PackageRollbackError(auth.error);
  if (!pkg) throw new PackageRollbackError('NOT_FOUND');
  if (checkDemoAdminAction(auth.value, 'changePackageStatusAction', { targetIsDemo: pkg.isDemo }) !== 'ALLOW') {
    throw new PackageRollbackError('DEMO_READ_ONLY');
  }

  const currentDayIds = await preReadPackageDayIds(tdb, input.packageId);
  if (!sameSortedIds(preDayIds, currentDayIds)) throw new PackageRetryError();
  if (pkg.version !== input.expectedVersion) throw new PackageRollbackError('STALE_VERSION');
  if (pkg.status !== input.from || !ALLOWED_PACKAGE_TRANSITIONS[pkg.status].includes(input.to)) {
    throw new PackageRollbackError('INVALID_STATUS');
  }
  if (input.to === 'on_sale') {
    await assertPackagePublishable(tdb, currentDayIds, lockedDays, lotteries, standRows, pkg.discountBps);
  }

  await tdb.execute(sql`UPDATE packages SET status = ${input.to}::package_status, version = version + 1 WHERE id = ${pkg.id}`);
  await recordPackageAudit(tdb, {
    actorId: auth.value.id,
    action: 'package.status',
    packageId: pkg.id,
    before: { status: pkg.status, version: pkg.version },
    after: { status: input.to, version: pkg.version + 1 },
  });
}

export async function changePackageStatus(
  db: Db,
  actor: Viewer | null,
  input: ChangePackageStatusInput,
): Promise<Result<PackageAdminRow, PackageAdminError>> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;
  if (!isPgId(input.packageId) || !isPgId(input.expectedVersion)) return { ok: false, error: 'INVALID_INPUT' };
  for (let attempt = 0; attempt < MAX_PACKAGE_LOCK_RETRIES; attempt++) {
    const preDayIds = await preReadPackageDayIds(db, input.packageId);
    try {
      await db.transaction((tx) => runChangeStatusAttempt(tx as unknown as Db, actor, input, preDayIds));
      if (input.to === 'cancelled') await closePendingBundleOrders(db, input.packageId);
      return { ok: true, value: (await loadAdminPackageRowById(db, input.packageId))! };
    } catch (err) {
      if (err instanceof PackageRetryError) continue;
      if (err instanceof PackageRollbackError) return { ok: false, error: err.code };
      throw err;
    }
  }
  return { ok: false, error: 'TOO_MANY_REQUESTS' };
}
