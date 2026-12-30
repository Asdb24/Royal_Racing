import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';

/**
 * Locks all packages containing the race day in ascending id order (canonical lock step 2).
 */
export async function lockPackagesForRaceDayCancelTx(
  tdb: Db,
  raceDayId: number,
): Promise<Array<{ id: number; status: string }>> {
  const rows = await queryRows<{ id: number; status: string }>(
    tdb,
    sql`
      SELECT p.id, p.status
      FROM package_race_days prd
      JOIN packages p ON p.id = prd.package_id
      WHERE prd.race_day_id = ${raceDayId}
      ORDER BY p.id ASC
      FOR UPDATE OF p
    `,
  );
  return rows.map((row) => ({ id: Number(row.id), status: row.status }));
}

/**
 * Closes any locked packages currently on_sale, incrementing version once. Idempotent on retry.
 */
export async function closeLockedOnSalePackagesTx(
  tdb: Db,
  lockedPackages: ReadonlyArray<{ id: number; status: string }>,
): Promise<number[]> {
  const ids = lockedPackages
    .filter((pkg) => pkg.status === 'on_sale')
    .map((pkg) => pkg.id);
  if (ids.length === 0) return [];
  const updated = await queryRows<{ id: number }>(
    tdb,
    sql`
      UPDATE packages
      SET status = 'closed'::package_status,
          version = version + 1
      WHERE id = ANY(${sql.param(ids)}::int[])
        AND status = 'on_sale'
      RETURNING id
    `,
  );
  return updated.map((row) => Number(row.id));
}
