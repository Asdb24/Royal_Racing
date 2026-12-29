import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';

const DEFAULT_CLEANUP_LIMIT = 100;

export async function cleanupImportPreviews(
  db: Db,
  limit = DEFAULT_CLEANUP_LIMIT,
): Promise<number> {
  const safeLimit = Math.max(1, Math.min(Math.trunc(limit), 1000));
  const deleted = await queryRows<{ id: number }>(
    db,
    sql`
      WITH doomed AS (
        SELECT id FROM import_previews
        WHERE (consumed_at IS NULL AND expires_at <= clock_timestamp())
           OR (consumed_at IS NOT NULL AND consumed_at <= clock_timestamp() - interval '24 hours')
        ORDER BY id
        LIMIT ${safeLimit}
        FOR UPDATE SKIP LOCKED
      )
      DELETE FROM import_previews p
      USING doomed d
      WHERE p.id = d.id
      RETURNING p.id
    `,
  );
  return deleted.length;
}
