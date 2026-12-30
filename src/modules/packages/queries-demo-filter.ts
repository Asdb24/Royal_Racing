import { sql, type SQL } from 'drizzle-orm';

/**
 * Returns a SQL predicate (referencing package alias `p`) that is always true
 * for real packages, and for demo packages checks they have not gone stale
 * due to real admin mutations (active ballot or zero/missing discounted prices).
 */
export function demoPackageIsHealthySql(): SQL {
  return sql`(
    p.is_demo = false
    OR (
      NOT EXISTS (
        SELECT 1
        FROM package_race_days prd_b
        JOIN lotteries l ON l.race_day_id = prd_b.race_day_id
        WHERE prd_b.package_id = p.id
          AND (
            l.status IN ('scheduled', 'open')
            OR (
              l.status = 'claim_window'
              AND l.claim_ends_at IS NOT NULL
              AND l.claim_ends_at > clock_timestamp()
            )
          )
      )
      AND NOT EXISTS (
        SELECT 1
        FROM package_race_days prd_p
        JOIN race_day_stands rds ON rds.race_day_id = prd_p.race_day_id
        JOIN stands st ON st.id = rds.stand_id
        WHERE prd_p.package_id = p.id
          AND st.kind = 'reserved'
          AND ((rds.price_minor::bigint * (10000 - p.discount_bps)) / 10000) <= 0
      )
      AND EXISTS (
        SELECT 1
        FROM package_race_days prd_c
        JOIN race_day_stands rds_c ON rds_c.race_day_id = prd_c.race_day_id
        JOIN stands st_c ON st_c.id = rds_c.stand_id
        WHERE prd_c.package_id = p.id
          AND st_c.kind = 'reserved'
          AND ((rds_c.price_minor::bigint * (10000 - p.discount_bps)) / 10000) > 0
        GROUP BY rds_c.stand_id
        HAVING count(DISTINCT prd_c.race_day_id) = (
          SELECT count(*)
          FROM package_race_days prd_cnt
          WHERE prd_cnt.package_id = p.id
        )
      )
    )
  )`;
}
