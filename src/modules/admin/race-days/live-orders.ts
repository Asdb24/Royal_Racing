import { sql, type SQL } from 'drizzle-orm';

/** For a query with `orders o`: the order still has a ticket or an add-on for that day. A cancelled one may have been worth no refund. */
export function orderIsLiveOnDay(raceDayId: number): SQL {
  return sql`(
    EXISTS (SELECT 1 FROM tickets t WHERE t.order_id = o.id AND t.race_day_id = ${raceDayId} AND t.status IN ('valid', 'used'))
    OR EXISTS (
      SELECT 1 FROM order_add_ons oa
      JOIN race_day_add_ons rdao ON rdao.id = oa.race_day_add_on_id
      WHERE oa.order_id = o.id AND rdao.race_day_id = ${raceDayId} AND oa.cancelled_at IS NULL
    )
  )`;
}
