import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';

const IMPORTER_LOCK_KEY = 728391045;

/**
 * Held until the transaction ends. Imports and venue edits take it before any
 * row lock, so only one of them changes the catalogue at a time.
 */
export async function lockImporter(tx: Db): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${IMPORTER_LOCK_KEY})`);
}
