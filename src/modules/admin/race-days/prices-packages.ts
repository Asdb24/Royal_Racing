import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { computeDiscountedPriceMinor } from '@/modules/packages';
import type { StandPriceInput } from '../types';

export interface LinkedPackageRow {
  id: number;
  slug: string;
  status: 'draft' | 'on_sale' | 'closed' | 'cancelled';
  discount_bps: number;
  is_demo: boolean;
}

export interface DraftPackageWarning {
  packageId: number;
  slug: string;
}

export async function lockPackagesForRaceDay(tdb: Db, raceDayId: number): Promise<LinkedPackageRow[]> {
  return queryRows<LinkedPackageRow>(
    tdb,
    sql`
      SELECT p.id, p.slug, p.status, p.discount_bps, p.is_demo
      FROM package_race_days prd
      JOIN packages p ON p.id = prd.package_id
      WHERE prd.race_day_id = ${raceDayId}
      ORDER BY p.id ASC
      FOR SHARE OF p
    `,
  );
}

export function checkPackageDiscountFloor(
  linkedPackages: readonly LinkedPackageRow[],
  prices: readonly StandPriceInput[],
  reservedStandIds: ReadonlySet<number>,
  actorIsDemo = false,
): { blocked: boolean; warnings: DraftPackageWarning[] } {
  const relevant = actorIsDemo ? linkedPackages : linkedPackages.filter((pkg) => !pkg.is_demo);
  const reservedPrices = prices.filter((p) => reservedStandIds.has(p.standId));
  if (reservedPrices.length === 0 || relevant.length === 0) {
    return { blocked: false, warnings: [] };
  }
  const warningMap = new Map<number, DraftPackageWarning>();
  for (const pkg of relevant) {
    const discountBps = Number(pkg.discount_bps);
    const hitsZero = reservedPrices.some((p) => computeDiscountedPriceMinor(p.priceMinor, discountBps) <= 0);
    if (!hitsZero) continue;
    if (pkg.status === 'on_sale') {
      return { blocked: true, warnings: [] };
    }
    if (pkg.status === 'draft') {
      warningMap.set(Number(pkg.id), { packageId: Number(pkg.id), slug: pkg.slug });
    }
  }
  return { blocked: false, warnings: [...warningMap.values()] };
}
