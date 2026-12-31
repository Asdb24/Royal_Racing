import { sql, type SQL } from 'drizzle-orm';

/**
 * Seats (`s`) a draw can give to a winner. A companion seat is only sold with
 * the wheelchair seat beside it, so the draw never promises one.
 */
export function drawableSeatConditionSql(raceDayId: SQL, now: SQL): SQL {
  return sql`(
    s.type <> 'companion'
    AND NOT EXISTS (
      SELECT 1 FROM seat_claims taken
      WHERE taken.race_day_id = ${raceDayId}
        AND taken.seat_id = s.id
        AND (
          taken.state IN ('sold', 'waitlist_held')
          OR (taken.state = 'held' AND taken.expires_at > ${now})
        )
    )
  )`;
}
