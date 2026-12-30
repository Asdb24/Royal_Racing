import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { requireActor } from '@/modules/access';
import type { Result, Viewer } from '@/modules/identity';
import { loadPackageDays, loadPackageStands } from './queries';
import {
  ALLOWED_PACKAGE_TRANSITIONS,
  type PackageAdminDetail,
  type PackageAdminRow,
  type PackageCurrency,
  type PackageStatus,
} from './types';

interface AdminPkgRowRaw {
  id: number;
  slug: string;
  venue_id: number;
  venue_slug: string;
  venue_name_en: string;
  venue_name_ja: string | null;
  name_en: string;
  name_ja: string;
  name_vi: string;
  description_en: string;
  description_ja: string;
  description_vi: string;
  status: PackageStatus;
  discount_bps: number;
  version: number;
  currency: PackageCurrency;
  is_demo: boolean;
  day_count: number;
  created_at: Date | string;
}

export function mapAdminPackageRow(r: AdminPkgRowRaw): PackageAdminRow {
  return {
    id: Number(r.id),
    slug: r.slug,
    venueId: Number(r.venue_id),
    venueSlug: r.venue_slug,
    venueNameEn: r.venue_name_en,
    venueNameJa: r.venue_name_ja,
    nameEn: r.name_en,
    nameJa: r.name_ja,
    nameVi: r.name_vi,
    descriptionEn: r.description_en,
    descriptionJa: r.description_ja,
    descriptionVi: r.description_vi,
    status: r.status,
    discountBps: Number(r.discount_bps),
    version: Number(r.version),
    currency: r.currency,
    isDemo: Boolean(r.is_demo),
    dayCount: Number(r.day_count),
    createdAt: new Date(r.created_at),
  };
}

export async function loadAdminPackageRowById(db: Db, packageId: number): Promise<PackageAdminRow | null> {
  const [row] = await queryRows<AdminPkgRowRaw>(
    db,
    sql`
      SELECT
        p.id, p.slug, p.venue_id, v.slug AS venue_slug, v.name_en AS venue_name_en,
        v.name_ja AS venue_name_ja, p.name_en, p.name_ja, p.name_vi,
        p.description_en, p.description_ja, p.description_vi,
        p.status, p.discount_bps, p.version, v.currency, p.is_demo,
        (SELECT count(*)::int FROM package_race_days prd WHERE prd.package_id = p.id) AS day_count,
        p.created_at
      FROM packages p
      JOIN venues v ON v.id = p.venue_id
      WHERE p.id = ${packageId}
      LIMIT 1
    `,
  );
  return row ? mapAdminPackageRow(row) : null;
}

export async function listAdminPackages(
  db: Db,
  actor: Viewer | null,
): Promise<Result<PackageAdminRow[], 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  const demoFilter = auth.value.isDemo ? sql`` : sql`WHERE p.is_demo = false`;
  const rows = await queryRows<AdminPkgRowRaw>(
    db,
    sql`
      SELECT
        p.id, p.slug, p.venue_id, v.slug AS venue_slug, v.name_en AS venue_name_en,
        v.name_ja AS venue_name_ja, p.name_en, p.name_ja, p.name_vi,
        p.description_en, p.description_ja, p.description_vi,
        p.status, p.discount_bps, p.version, v.currency, p.is_demo,
        count(prd.race_day_id)::int AS day_count,
        p.created_at
      FROM packages p
      JOIN venues v ON v.id = p.venue_id
      LEFT JOIN package_race_days prd ON prd.package_id = p.id
      ${demoFilter}
      GROUP BY p.id, v.id
      ORDER BY p.created_at DESC, p.id DESC
    `,
  );
  return { ok: true, value: rows.map(mapAdminPackageRow) };
}

export async function getAdminPackageDetail(
  db: Db,
  actor: Viewer | null,
  slug: string,
): Promise<Result<PackageAdminDetail | null, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  const [row] = await queryRows<AdminPkgRowRaw>(
    db,
    sql`
      SELECT
        p.id, p.slug, p.venue_id, v.slug AS venue_slug, v.name_en AS venue_name_en,
        v.name_ja AS venue_name_ja, p.name_en, p.name_ja, p.name_vi,
        p.description_en, p.description_ja, p.description_vi,
        p.status, p.discount_bps, p.version, v.currency, p.is_demo,
        (SELECT count(*)::int FROM package_race_days prd WHERE prd.package_id = p.id) AS day_count,
        p.created_at
      FROM packages p
      JOIN venues v ON v.id = p.venue_id
      WHERE p.slug = ${slug}
      LIMIT 1
    `,
  );
  if (!row) return { ok: true, value: null };
  // Real admins never see demo bundles; demo admins may read real bundles (mutations stay DEMO_READ_ONLY).
  if (!auth.value.isDemo && row.is_demo) return { ok: true, value: null };
  const base = mapAdminPackageRow(row);
  const days = await loadPackageDays(db, base.id);
  const stands = await loadPackageStands(db, base.id, base.discountBps, days.map((d) => d.raceDayId));
  return {
    ok: true,
    value: {
      ...base,
      days,
      stands,
      allowedTransitions: ALLOWED_PACKAGE_TRANSITIONS[base.status],
    },
  };
}
