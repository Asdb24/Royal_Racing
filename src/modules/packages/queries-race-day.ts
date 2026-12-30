import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { loadPackageDays, loadPackageStands } from './queries';
import { demoPackageIsHealthySql } from './queries-demo-filter';
import type { PackageCurrency, RaceDayPackageBanner } from './types';

export async function listPackagesForRaceDay(
  db: Db,
  raceDayId: number,
  opts: { viewerIsDemo?: boolean } = {},
): Promise<RaceDayPackageBanner[]> {
  if (!isPgId(raceDayId)) return [];
  const demoFlag = Boolean(opts.viewerIsDemo);
  const rows = await queryRows<{
    id: number;
    slug: string;
    name_en: string;
    name_ja: string;
    name_vi: string;
    discount_bps: number;
    currency: PackageCurrency;
  }>(
    db,
    sql`
      SELECT
        p.id, p.slug, p.name_en, p.name_ja, p.name_vi, p.discount_bps, v.currency
      FROM package_race_days prd
      JOIN packages p ON p.id = prd.package_id
      JOIN venues v ON v.id = p.venue_id
      WHERE prd.race_day_id = ${raceDayId} AND p.status = 'on_sale' AND p.is_demo = ${demoFlag}
        AND NOT EXISTS (
          SELECT 1 FROM package_race_days prd2 JOIN race_days rd2 ON rd2.id = prd2.race_day_id
          WHERE prd2.package_id = p.id AND rd2.status <> 'on_sale'
        )
        AND ${demoPackageIsHealthySql()}
      ORDER BY p.created_at DESC, p.id DESC
    `,
  );

  const banners: RaceDayPackageBanner[] = [];
  for (const row of rows) {
    const packageId = Number(row.id);
    const discountBps = Number(row.discount_bps);
    const days = await loadPackageDays(db, packageId);
    const stands = await loadPackageStands(
      db,
      packageId,
      discountBps,
      days.map((d) => d.raceDayId),
    );
    const cheapest = [...stands].sort((a, b) => a.totalDiscountedMinor - b.totalDiscountedMinor)[0] ?? null;
    banners.push({
      id: packageId,
      slug: row.slug,
      nameEn: row.name_en,
      nameJa: row.name_ja,
      nameVi: row.name_vi,
      discountBps,
      currency: row.currency,
      days,
      minOriginalMinor: cheapest ? cheapest.totalOriginalMinor : null,
      minDiscountedMinor: cheapest ? cheapest.totalDiscountedMinor : null,
      maxSavingsMinor: cheapest ? cheapest.totalOriginalMinor - cheapest.totalDiscountedMinor : null,
    });
  }
  return banners;
}
