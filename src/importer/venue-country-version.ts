import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import type { ExistingVenues, VenuePlan } from './venues';

/**
 * A racecourse that moves country sells in another currency. A price form opened before
 * the move must not be saved as the same number in the new currency, so its race days
 * get a new version. The caller already holds their locks.
 */
export async function bumpVersionsAfterCountryChange(tx: Db, venueSlugs: readonly string[]): Promise<void> {
  if (venueSlugs.length === 0) return;
  await tx.execute(sql`
    UPDATE race_days SET version = version + 1
    WHERE status <> 'finished'
      AND venue_id IN (SELECT id FROM venues WHERE slug = ANY(${sql.param([...venueSlugs])}::text[]))
  `);
}

/** The same for an import, which may move several racecourses at once. */
export async function bumpVersionsOfMovedVenues(tx: Db, plan: VenuePlan, existing: ExistingVenues): Promise<void> {
  const moved = plan.toWrite
    .map((row) => row.data)
    .filter((venue) => (existing.countryBySlug.get(venue.slug) ?? venue.country) !== venue.country);
  await bumpVersionsAfterCountryChange(tx, moved.map((venue) => venue.slug));
}
