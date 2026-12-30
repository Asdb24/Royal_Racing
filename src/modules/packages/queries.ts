import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { computeDiscountedPriceMinor } from './pricing';
import { demoPackageIsHealthySql } from './queries-demo-filter';
import type {
  PackageCurrency,
  PackageDayInfo,
  PackageDetail,
  PackageReservedStandCode,
  PackageStandOption,
  PackageStatus,
  PackageSummary,
} from './types';

export { getPackageStandSeats } from './queries-seats';

interface SummaryQueryRow {
  id: number;
  slug: string;
  venue_id: number;
  venue_slug: string;
  venue_name_en: string;
  venue_name_ja: string | null;
  name_en: string;
  name_ja: string;
  name_vi: string;
  status: PackageStatus;
  discount_bps: number;
  currency: PackageCurrency;
  is_demo: boolean;
  day_count: number;
  first_date: string | null;
  last_date: string | null;
}

export async function loadPackageDays(db: Db, packageId: number): Promise<PackageDayInfo[]> {
  const rows = await queryRows<{
    race_day_id: number;
    slug: string;
    on_date: string;
    first_race_at: Date | string;
    time_estimated: boolean;
    status: PackageDayInfo['status'];
    date_status: PackageDayInfo['dateStatus'];
    day_order: number;
    featured_name_en: string | null;
    featured_name_ja: string | null;
  }>(
    db,
    sql`
      SELECT
        prd.race_day_id, rd.slug, rd.on_date, rd.first_race_at, rd.time_estimated,
        rd.status, rd.date_status, prd.day_order,
        fr.name_en AS featured_name_en, fr.name_ja AS featured_name_ja
      FROM package_race_days prd
      JOIN race_days rd ON rd.id = prd.race_day_id
      LEFT JOIN LATERAL (
        SELECT rs.name_en, rs.name_ja FROM races r
        JOIN race_series rs ON rs.id = r.series_id
        WHERE r.race_day_id = rd.id
        ORDER BY r.grade IS NULL ASC, r.grade ASC, r.id ASC
        LIMIT 1
      ) fr ON true
      WHERE prd.package_id = ${packageId}
      ORDER BY prd.day_order ASC
    `,
  );
  return rows.map((r) => ({
    raceDayId: Number(r.race_day_id),
    slug: r.slug,
    onDate: r.on_date,
    firstRaceAt: new Date(r.first_race_at),
    timeEstimated: Boolean(r.time_estimated),
    status: r.status,
    dateStatus: r.date_status,
    dayOrder: Number(r.day_order),
    featuredRaceNameEn: r.featured_name_en,
    featuredRaceNameJa: r.featured_name_ja,
  }));
}

export async function loadPackageStands(
  db: Db,
  packageId: number,
  discountBps: number,
  dayIds: readonly number[],
): Promise<PackageStandOption[]> {
  if (dayIds.length === 0) return [];
  const rows = await queryRows<{
    stand_id: number;
    code: PackageReservedStandCode;
    capacity: number;
    covered: boolean;
    currency: PackageCurrency;
    race_day_id: number;
    price_minor: number;
  }>(
    db,
    sql`
      SELECT
        rds.stand_id, st.code, st.capacity, st.covered, rds.currency,
        rds.race_day_id, rds.price_minor
      FROM package_race_days prd
      JOIN race_day_stands rds ON rds.race_day_id = prd.race_day_id
      JOIN stands st ON st.id = rds.stand_id
      WHERE prd.package_id = ${packageId} AND st.kind = 'reserved'
      ORDER BY CASE st.code WHEN 'bend' THEN 1 WHEN 'main' THEN 2 WHEN 'finish' THEN 3 ELSE 4 END, prd.day_order ASC
    `,
  );
  const grouped = new Map<number, { meta: Omit<PackageStandOption, 'totalOriginalMinor' | 'totalDiscountedMinor' | 'perDay'>; perDay: PackageStandOption['perDay'] }>();
  for (const r of rows) {
    const standId = Number(r.stand_id);
    const original = Number(r.price_minor);
    const discounted = computeDiscountedPriceMinor(original, discountBps);
    const cur = grouped.get(standId) ?? {
      meta: { standId, code: r.code, capacity: Number(r.capacity), covered: Boolean(r.covered), currency: r.currency },
      perDay: [],
    };
    cur.perDay.push({ raceDayId: Number(r.race_day_id), originalPriceMinor: original, discountedPriceMinor: discounted });
    grouped.set(standId, cur);
  }
  const daySet = new Set(dayIds);
  const options: PackageStandOption[] = [];
  for (const entry of grouped.values()) {
    if (entry.perDay.length !== daySet.size) continue;
    options.push({
      ...entry.meta,
      perDay: entry.perDay,
      totalOriginalMinor: entry.perDay.reduce((s, d) => s + d.originalPriceMinor, 0),
      totalDiscountedMinor: entry.perDay.reduce((s, d) => s + d.discountedPriceMinor, 0),
    });
  }
  return options;
}

async function computeMinPricesByPackage(
  db: Db,
  rows: ReadonlyArray<{ id: number; discount_bps: number; day_count: number }>,
): Promise<Map<number, number | null>> {
  const result = new Map<number, number | null>();
  if (rows.length === 0) return result;
  const ids = sql.join(rows.map((r) => sql`${Number(r.id)}::int`), sql`, `);
  const priceRows = await queryRows<{ package_id: number; stand_id: number; price_minor: number }>(
    db,
    sql`
      SELECT prd.package_id, rds.stand_id, rds.price_minor
      FROM package_race_days prd
      JOIN race_day_stands rds ON rds.race_day_id = prd.race_day_id
      JOIN stands st ON st.id = rds.stand_id
      WHERE prd.package_id IN (${ids}) AND st.kind = 'reserved'
    `,
  );
  const byPkg = new Map<number, Map<number, number[]>>();
  for (const pr of priceRows) {
    const pid = Number(pr.package_id);
    const sid = Number(pr.stand_id);
    const sMap = byPkg.get(pid) ?? new Map<number, number[]>();
    const list = sMap.get(sid) ?? [];
    list.push(Number(pr.price_minor));
    sMap.set(sid, list);
    byPkg.set(pid, sMap);
  }
  for (const row of rows) {
    const pid = Number(row.id);
    const dayCount = Number(row.day_count);
    const sMap = byPkg.get(pid);
    if (!sMap || dayCount === 0) { result.set(pid, null); continue; }
    let minTotal: number | null = null;
    for (const prices of sMap.values()) {
      if (prices.length !== dayCount) continue;
      const total = prices.reduce((s, p) => s + computeDiscountedPriceMinor(p, Number(row.discount_bps)), 0);
      if (minTotal === null || total < minTotal) minTotal = total;
    }
    result.set(pid, minTotal);
  }
  return result;
}

export async function listPackages(
  db: Db,
  opts: { venueSlug?: string; includeDraft?: boolean; viewerIsDemo?: boolean } = {},
): Promise<PackageSummary[]> {
  const demoFilter = opts.viewerIsDemo ? sql`p.is_demo = true` : sql`p.is_demo = false`;
  const statusFilter = opts.includeDraft ? sql`p.status IN ('draft', 'on_sale', 'closed')` : sql`p.status = 'on_sale'`;
  const daysFilter = opts.includeDraft
    ? sql``
    : sql`AND EXISTS (SELECT 1 FROM package_race_days prd2 WHERE prd2.package_id = p.id) AND NOT EXISTS (SELECT 1 FROM package_race_days prd2 JOIN race_days rd2 ON rd2.id = prd2.race_day_id WHERE prd2.package_id = p.id AND rd2.status <> 'on_sale') AND ${demoPackageIsHealthySql()}`;
  const venueFilter = opts.venueSlug ? sql`AND v.slug = ${opts.venueSlug}` : sql``;
  const rows = await queryRows<SummaryQueryRow>(
    db,
    sql`
      SELECT
        p.id, p.slug, p.venue_id, v.slug AS venue_slug, v.name_en AS venue_name_en,
        v.name_ja AS venue_name_ja, p.name_en, p.name_ja, p.name_vi,
        p.status, p.discount_bps, v.currency, p.is_demo,
        count(prd.race_day_id)::int AS day_count,
        min(rd.on_date)::text AS first_date,
        max(rd.on_date)::text AS last_date
      FROM packages p
      JOIN venues v ON v.id = p.venue_id
      LEFT JOIN package_race_days prd ON prd.package_id = p.id
      LEFT JOIN race_days rd ON rd.id = prd.race_day_id
      WHERE ${demoFilter} AND ${statusFilter} ${daysFilter} ${venueFilter}
      GROUP BY p.id, v.id
      ORDER BY p.created_at DESC, p.id DESC
    `,
  );
  const mins = await computeMinPricesByPackage(db, rows);
  return rows.map((r) => ({
    id: Number(r.id), slug: r.slug, venueId: Number(r.venue_id), venueSlug: r.venue_slug,
    venueNameEn: r.venue_name_en, venueNameJa: r.venue_name_ja, nameEn: r.name_en, nameJa: r.name_ja,
    nameVi: r.name_vi, status: r.status, discountBps: Number(r.discount_bps), currency: r.currency,
    dayCount: Number(r.day_count), firstDate: r.first_date, lastDate: r.last_date,
    minPriceMinor: mins.get(Number(r.id)) ?? null, isDemo: Boolean(r.is_demo),
  }));
}

export async function getPackageDetail(
  db: Db,
  slug: string,
  opts: { viewerIsDemo?: boolean } = {},
): Promise<PackageDetail | null> {
  const demoFlag = Boolean(opts.viewerIsDemo);
  const [row] = await queryRows<{
    id: number; slug: string; venue_id: number; venue_slug: string; venue_name_en: string;
    venue_name_ja: string | null; venue_timezone: string; name_en: string; name_ja: string;
    name_vi: string; description_en: string; description_ja: string; description_vi: string;
    status: PackageStatus; discount_bps: number; version: number; currency: PackageCurrency; is_demo: boolean;
  }>(
    db,
    sql`
      SELECT
        p.id, p.slug, p.venue_id, v.slug AS venue_slug, v.name_en AS venue_name_en,
        v.name_ja AS venue_name_ja, v.timezone AS venue_timezone,
        p.name_en, p.name_ja, p.name_vi, p.description_en, p.description_ja, p.description_vi,
        p.status, p.discount_bps, p.version, v.currency, p.is_demo
      FROM packages p JOIN venues v ON v.id = p.venue_id
      WHERE p.slug = ${slug} AND p.is_demo = ${demoFlag} AND p.status IN ('on_sale', 'closed')
        AND (p.status <> 'on_sale' OR EXISTS (SELECT 1 FROM package_race_days prd_d WHERE prd_d.package_id = p.id))
        AND (p.status <> 'on_sale' OR ${demoPackageIsHealthySql()})
      LIMIT 1
    `,
  );
  if (!row) return null;
  const packageId = Number(row.id);
  const days = await loadPackageDays(db, packageId);
  if (row.status === 'on_sale' && days.length === 0) return null;
  const stands = await loadPackageStands(db, packageId, Number(row.discount_bps), days.map((d) => d.raceDayId));
  return {
    id: packageId, slug: row.slug, venueId: Number(row.venue_id), venueSlug: row.venue_slug,
    venueNameEn: row.venue_name_en, venueNameJa: row.venue_name_ja, venueTimezone: row.venue_timezone,
    nameEn: row.name_en, nameJa: row.name_ja, nameVi: row.name_vi,
    descriptionEn: row.description_en, descriptionJa: row.description_ja, descriptionVi: row.description_vi,
    status: row.status, discountBps: Number(row.discount_bps), version: Number(row.version),
    currency: row.currency, isDemo: Boolean(row.is_demo), days, stands,
  };
}
