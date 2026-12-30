import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';

const DEFAULT_MAX_AGE_HOURS = 24;
const DEFAULT_CLEANUP_LIMIT = 500;

export async function cleanupRateLimits(
  db: Db,
  opts: { maxAgeHours?: number; limit?: number } = {},
): Promise<number> {
  const safeHours = Math.max(1, Math.min(Math.trunc(opts.maxAgeHours ?? DEFAULT_MAX_AGE_HOURS), 24 * 365));
  const safeLimit = Math.max(1, Math.min(Math.trunc(opts.limit ?? DEFAULT_CLEANUP_LIMIT), 2000));
  const deleted = await queryRows<{ id: string }>(
    db,
    sql`
      WITH doomed AS (
        SELECT id FROM rate_limits
        WHERE last_request <= floor(extract(epoch FROM (clock_timestamp() - make_interval(hours => ${safeHours}::int))) * 1000)::bigint
        ORDER BY last_request ASC, id ASC
        LIMIT ${safeLimit}
        FOR UPDATE SKIP LOCKED
      )
      DELETE FROM rate_limits r
      USING doomed d
      WHERE r.id = d.id
      RETURNING r.id
    `,
  );
  return deleted.length;
}
