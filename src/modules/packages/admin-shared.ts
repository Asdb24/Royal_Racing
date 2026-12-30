import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import type { PackageAdminError, PackageStatus } from './types';

export const MAX_PACKAGE_LOCK_RETRIES = 3;

export class PackageRollbackError extends Error {
  readonly code: PackageAdminError;
  constructor(code: PackageAdminError) {
    super(`Package rollback: ${code}`);
    this.code = code;
  }
}

export class PackageRetryError extends Error {
  constructor() {
    super('Package days changed during lock acquisition');
  }
}

export interface LockedPackageRow {
  id: number;
  slug: string;
  venueId: number;
  nameEn: string;
  nameJa: string;
  nameVi: string;
  descriptionEn: string;
  descriptionJa: string;
  descriptionVi: string;
  status: PackageStatus;
  discountBps: number;
  version: number;
  isDemo: boolean;
}

export function sameSortedIds(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function sortedUniqueIds(ids: readonly number[]): number[] {
  return [...new Set(ids)].sort((a, b) => a - b);
}

export function intListSql(ids: readonly number[]) {
  return sql.join(ids.map((id) => sql`${id}::int`), sql`, `);
}

export async function preReadPackageDayIds(db: Db, packageId: number): Promise<number[]> {
  const rows = await queryRows<{ race_day_id: number }>(
    db,
    sql`SELECT race_day_id FROM package_race_days WHERE package_id = ${packageId} ORDER BY race_day_id ASC`,
  );
  return rows.map((r) => Number(r.race_day_id));
}

export async function lockPackageForUpdate(tdb: Db, packageId: number): Promise<LockedPackageRow | null> {
  const [r] = await queryRows<{
    id: number; slug: string; venue_id: number;
    name_en: string; name_ja: string; name_vi: string;
    description_en: string; description_ja: string; description_vi: string;
    status: PackageStatus; discount_bps: number; version: number; is_demo: boolean;
  }>(
    tdb,
    sql`
      SELECT
        id, slug, venue_id, name_en, name_ja, name_vi,
        description_en, description_ja, description_vi,
        status, discount_bps, version, is_demo
      FROM packages
      WHERE id = ${packageId}
      FOR UPDATE
    `,
  );
  if (!r) return null;
  return {
    id: Number(r.id), slug: r.slug, venueId: Number(r.venue_id),
    nameEn: r.name_en, nameJa: r.name_ja, nameVi: r.name_vi,
    descriptionEn: r.description_en, descriptionJa: r.description_ja, descriptionVi: r.description_vi,
    status: r.status, discountBps: Number(r.discount_bps), version: Number(r.version),
    isDemo: Boolean(r.is_demo),
  };
}

export async function lockReservedDayStandsForShare(
  tdb: Db,
  dayIds: readonly number[],
): Promise<Array<{ raceDayId: number; standId: number; priceMinor: number }>> {
  if (dayIds.length === 0) return [];
  const rows = await queryRows<{ race_day_id: number; stand_id: number; price_minor: number }>(
    tdb,
    sql`
      SELECT rds.race_day_id, rds.stand_id, rds.price_minor
      FROM race_day_stands rds
      JOIN stands st ON st.id = rds.stand_id
      WHERE rds.race_day_id IN (${intListSql(dayIds)}) AND st.kind = 'reserved'
      ORDER BY rds.id ASC
      FOR SHARE OF rds
    `,
  );
  return rows.map((r) => ({
    raceDayId: Number(r.race_day_id),
    standId: Number(r.stand_id),
    priceMinor: Number(r.price_minor),
  }));
}

export async function lockDaysWithMetaForShare(
  tdb: Db,
  dayIds: readonly number[],
): Promise<Map<number, { id: number; venueId: number; status: string; firstRaceAt: Date }>> {
  if (dayIds.length === 0) return new Map();
  const rows = await queryRows<{ id: number; venue_id: number; status: string; first_race_at: Date | string }>(
    tdb,
    sql`
      SELECT id, venue_id, status, first_race_at
      FROM race_days
      WHERE id IN (${intListSql(dayIds)})
      ORDER BY id ASC
      FOR SHARE
    `,
  );
  return new Map(
    rows.map((r) => [
      Number(r.id),
      { id: Number(r.id), venueId: Number(r.venue_id), status: r.status, firstRaceAt: new Date(r.first_race_at) },
    ]),
  );
}

export async function recordPackageAudit(
  tdb: Db,
  input: { actorId: string; action: string; packageId: number; before: Record<string, unknown> | null; after: Record<string, unknown> },
): Promise<void> {
  await tdb.execute(sql`
    INSERT INTO audit_logs (actor_id, action, entity, entity_id, before, after)
    VALUES (
      ${input.actorId}, ${input.action}, 'package', ${String(input.packageId)},
      ${input.before ? JSON.stringify(input.before) : null}::jsonb,
      ${JSON.stringify(input.after)}::jsonb
    )
  `);
}
