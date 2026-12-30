import { sql, type SQL } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';

/**
 * Single shared SQL predicate defining whether a race day has real (non-demo) customer activity:
 * - any real order (all statuses) referencing the day via orders.race_day_id or order_items.race_day_id
 * - any real lottery (all statuses)
 * - any real non-cancelled package containing the day
 * - any real active waitlist entry ('waiting' or 'offered')
 */
export function realRaceDayActivityExistsSql(raceDayIdExpr: SQL): SQL {
  return sql`(
    EXISTS (
      SELECT 1 FROM orders o
      WHERE o.is_demo = false
        AND (
          o.race_day_id = ${raceDayIdExpr}
          OR EXISTS (
            SELECT 1 FROM order_items oi
            WHERE oi.order_id = o.id AND oi.race_day_id = ${raceDayIdExpr}
          )
        )
    )
    OR EXISTS (
      SELECT 1 FROM lotteries l
      WHERE l.race_day_id = ${raceDayIdExpr} AND l.is_demo = false
    )
    OR EXISTS (
      SELECT 1 FROM package_race_days prd
      JOIN packages p ON p.id = prd.package_id
      WHERE prd.race_day_id = ${raceDayIdExpr}
        AND p.is_demo = false
        AND p.status <> 'cancelled'
    )
    OR EXISTS (
      SELECT 1 FROM waitlist_entries we
      WHERE we.race_day_id = ${raceDayIdExpr}
        AND we.is_demo = false
        AND we.status IN ('waiting', 'offered')
    )
  )`;
}

export async function hasRealRaceDayActivity(db: Db, raceDayId: number): Promise<boolean> {
  const [row] = await queryRows<{ has_real: boolean }>(
    db,
    sql`SELECT ${realRaceDayActivityExistsSql(sql`${raceDayId}::int`)} AS has_real`,
  );
  return row?.has_real === true;
}

/** A real visitor asked to hear when this race day, or a race run on it, goes on sale. */
export function realOnSaleAlertExistsSql(raceDayIdExpr: SQL): SQL {
  return sql`EXISTS (
    SELECT 1 FROM race_alerts ra
    JOIN users u ON u.id = ra.user_id
    WHERE u.is_demo = false
      AND ra.notify_on_sale = true
      AND (
        ra.race_day_id = ${raceDayIdExpr}
        OR ra.race_series_id IN (SELECT r.series_id FROM races r WHERE r.race_day_id = ${raceDayIdExpr})
      )
  )`;
}

/**
 * Whether a demo admin must leave the sale status of this day alone. Their changes send no mail to real visitors,
 * so opening a day that real visitors wait for would use up their reminder in silence.
 */
export async function isRaceDayStatusProtectedFromDemo(db: Db, raceDayId: number): Promise<boolean> {
  const day = sql`${raceDayId}::int`;
  const [row] = await queryRows<{ is_protected: boolean }>(
    db,
    sql`SELECT (${realRaceDayActivityExistsSql(day)} OR ${realOnSaleAlertExistsSql(day)}) AS is_protected`,
  );
  return row?.is_protected === true;
}
