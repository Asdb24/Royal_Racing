import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { lockAndVerifyActor, requireActor } from '@/modules/access';
import { checkDemoAdminAction } from '@/modules/demo';
import type { Result, Viewer } from '@/modules/identity';
import { loadAdminPackageRowById } from './admin-queries';
import {
  intListSql,
  lockDaysWithMetaForShare,
  lockPackageForUpdate,
  lockReservedDayStandsForShare,
  MAX_PACKAGE_LOCK_RETRIES,
  PackageRetryError,
  PackageRollbackError,
  preReadPackageDayIds,
  recordPackageAudit,
  sameSortedIds,
  sortedUniqueIds,
} from './admin-shared';
import {
  PACKAGE_DISCOUNT_BPS_MAX,
  PACKAGE_DISCOUNT_BPS_MIN,
  type PackageAdminError,
  type PackageAdminRow,
  type SetPackageDaysInput,
  type UpdatePackageInput,
} from './types';

function validateUpdateFields(input: UpdatePackageInput): boolean {
  if (!isPgId(input.packageId) || !isPgId(input.expectedVersion)) return false;
  if (input.nameEn !== undefined && !input.nameEn.trim()) return false;
  if (input.nameJa !== undefined && !input.nameJa.trim()) return false;
  if (input.nameVi !== undefined && !input.nameVi.trim()) return false;
  if (input.venueId !== undefined && !isPgId(input.venueId)) return false;
  if (input.discountBps !== undefined) {
    if (!Number.isInteger(input.discountBps) || input.discountBps < PACKAGE_DISCOUNT_BPS_MIN || input.discountBps > PACKAGE_DISCOUNT_BPS_MAX) {
      return false;
    }
  }
  return true;
}

async function runUpdatePackageAttempt(tdb: Db, actor: Viewer | null, input: UpdatePackageInput, preDayIds: number[]): Promise<void> {
  await lockDaysWithMetaForShare(tdb, preDayIds);
  const pkg = await lockPackageForUpdate(tdb, input.packageId);
  if (input.discountBps !== undefined) await lockReservedDayStandsForShare(tdb, preDayIds);
  const auth = await lockAndVerifyActor(tdb, actor, 'admin');
  if (!auth.ok) throw new PackageRollbackError(auth.error);
  if (!pkg) throw new PackageRollbackError('NOT_FOUND');
  if (checkDemoAdminAction(auth.value, 'updatePackageAction', { targetIsDemo: pkg.isDemo }) !== 'ALLOW') {
    throw new PackageRollbackError('DEMO_READ_ONLY');
  }
  const currentDayIds = await preReadPackageDayIds(tdb, input.packageId);
  if (!sameSortedIds(preDayIds, currentDayIds)) throw new PackageRetryError();
  if (pkg.version !== input.expectedVersion) throw new PackageRollbackError('STALE_VERSION');

  const changingDiscount = input.discountBps !== undefined && input.discountBps !== pkg.discountBps;
  const changingVenue = input.venueId !== undefined && input.venueId !== pkg.venueId;
  if ((changingDiscount || changingVenue) && pkg.status !== 'draft') throw new PackageRollbackError('PACKAGE_LOCKED');
  if (changingVenue && currentDayIds.length > 0) throw new PackageRollbackError('PACKAGE_HAS_DAYS');

  const next = {
    nameEn: input.nameEn?.trim() ?? pkg.nameEn, nameJa: input.nameJa?.trim() ?? pkg.nameJa,
    nameVi: input.nameVi?.trim() ?? pkg.nameVi,
    descriptionEn: input.descriptionEn?.trim() ?? pkg.descriptionEn,
    descriptionJa: input.descriptionJa?.trim() ?? pkg.descriptionJa,
    descriptionVi: input.descriptionVi?.trim() ?? pkg.descriptionVi,
    discountBps: input.discountBps ?? pkg.discountBps, venueId: input.venueId ?? pkg.venueId,
  };
  await tdb.execute(sql`
    UPDATE packages SET
      name_en = ${next.nameEn}, name_ja = ${next.nameJa}, name_vi = ${next.nameVi},
      description_en = ${next.descriptionEn}, description_ja = ${next.descriptionJa}, description_vi = ${next.descriptionVi},
      discount_bps = ${next.discountBps}, venue_id = ${next.venueId}, version = version + 1
    WHERE id = ${pkg.id}
  `);
  await recordPackageAudit(tdb, {
    actorId: auth.value.id, action: 'package.update', packageId: pkg.id,
    before: { discountBps: pkg.discountBps, venueId: pkg.venueId, version: pkg.version },
    after: { discountBps: next.discountBps, venueId: next.venueId, version: pkg.version + 1 },
  });
}

export async function updatePackage(db: Db, actor: Viewer | null, input: UpdatePackageInput): Promise<Result<PackageAdminRow, PackageAdminError>> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;
  if (!validateUpdateFields(input)) return { ok: false, error: 'INVALID_INPUT' };
  for (let attempt = 0; attempt < MAX_PACKAGE_LOCK_RETRIES; attempt++) {
    const preDayIds = await preReadPackageDayIds(db, input.packageId);
    try {
      await db.transaction((tx) => runUpdatePackageAttempt(tx as unknown as Db, actor, input, preDayIds));
      return { ok: true, value: (await loadAdminPackageRowById(db, input.packageId))! };
    } catch (err) {
      if (err instanceof PackageRetryError) continue;
      if (err instanceof PackageRollbackError) return { ok: false, error: err.code };
      throw err;
    }
  }
  return { ok: false, error: 'TOO_MANY_REQUESTS' };
}

async function runSetDaysAttempt(tdb: Db, actor: Viewer | null, input: SetPackageDaysInput, preDayIds: number[], newDayIds: number[]): Promise<void> {
  const lockDayIds = sortedUniqueIds([...preDayIds, ...newDayIds]);
  const lockedDays = await lockDaysWithMetaForShare(tdb, lockDayIds);
  const pkg = await lockPackageForUpdate(tdb, input.packageId);
  if (newDayIds.length > 0) {
    await queryRows<{ id: number }>(tdb, sql`SELECT id FROM lotteries WHERE race_day_id IN (${intListSql(newDayIds)}) ORDER BY id ASC FOR SHARE`);
  }
  await lockReservedDayStandsForShare(tdb, newDayIds);
  const auth = await lockAndVerifyActor(tdb, actor, 'admin');
  if (!auth.ok) throw new PackageRollbackError(auth.error);
  if (!pkg) throw new PackageRollbackError('NOT_FOUND');
  if (checkDemoAdminAction(auth.value, 'setPackageDaysAction', { targetIsDemo: pkg.isDemo }) !== 'ALLOW') {
    throw new PackageRollbackError('DEMO_READ_ONLY');
  }
  const currentDayIds = await preReadPackageDayIds(tdb, input.packageId);
  if (!sameSortedIds(preDayIds, currentDayIds)) throw new PackageRetryError();
  if (pkg.version !== input.expectedVersion) throw new PackageRollbackError('STALE_VERSION');
  if (pkg.status !== 'draft') throw new PackageRollbackError('PACKAGE_LOCKED');

  for (const id of newDayIds) {
    const day = lockedDays.get(id);
    if (!day) throw new PackageRollbackError('NOT_FOUND');
    if (day.venueId !== pkg.venueId) throw new PackageRollbackError('VENUE_MISMATCH');
    if (day.status === 'finished' || day.status === 'cancelled') throw new PackageRollbackError('DAYS_NOT_READY');
  }
  if (newDayIds.length > 0) {
    const activeBallots = await queryRows<{ id: number }>(
      tdb,
      sql`SELECT id FROM lotteries WHERE race_day_id IN (${intListSql(newDayIds)}) AND status NOT IN ('completed', 'cancelled') LIMIT 1`,
    );
    if (activeBallots.length > 0) throw new PackageRollbackError('BALLOT_ACTIVE');
  }

  const ordered = newDayIds.map((id) => lockedDays.get(id)!).sort((a, b) => a.firstRaceAt.getTime() - b.firstRaceAt.getTime() || a.id - b.id);
  await tdb.execute(sql`DELETE FROM package_race_days WHERE package_id = ${pkg.id}`);
  for (let i = 0; i < ordered.length; i++) {
    const day = ordered[i]!;
    await tdb.execute(sql`
      INSERT INTO package_race_days (package_id, race_day_id, venue_id, day_order)
      VALUES (${pkg.id}, ${day.id}, ${pkg.venueId}, ${i + 1})
    `);
  }
  await tdb.execute(sql`UPDATE packages SET version = version + 1 WHERE id = ${pkg.id}`);
  await recordPackageAudit(tdb, {
    actorId: auth.value.id, action: 'package.set_days', packageId: pkg.id,
    before: { raceDayIds: currentDayIds, version: pkg.version },
    after: { raceDayIds: ordered.map((d) => d.id), version: pkg.version + 1 },
  });
}

export async function setPackageDays(db: Db, actor: Viewer | null, input: SetPackageDaysInput): Promise<Result<PackageAdminRow, PackageAdminError>> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;
  if (!isPgId(input.packageId) || !isPgId(input.expectedVersion) || input.raceDayIds.some((id) => !isPgId(id))) {
    return { ok: false, error: 'INVALID_INPUT' };
  }
  const newDayIds = sortedUniqueIds(input.raceDayIds);
  for (let attempt = 0; attempt < MAX_PACKAGE_LOCK_RETRIES; attempt++) {
    const preDayIds = await preReadPackageDayIds(db, input.packageId);
    try {
      await db.transaction((tx) => runSetDaysAttempt(tx as unknown as Db, actor, input, preDayIds, newDayIds));
      return { ok: true, value: (await loadAdminPackageRowById(db, input.packageId))! };
    } catch (err) {
      if (err instanceof PackageRetryError) continue;
      if (err instanceof PackageRollbackError) return { ok: false, error: err.code };
      throw err;
    }
  }
  return { ok: false, error: 'TOO_MANY_REQUESTS' };
}
