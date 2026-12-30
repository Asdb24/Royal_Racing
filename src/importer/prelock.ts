import { sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db/client';
import type { VenueRow } from './rows';

export interface PrelockInput {
  seasons?: readonly number[];
  venues?: readonly VenueRow[];
  /** Extras are offered on every race day, so all of them are locked. */
  everyRaceDay?: boolean;
}

function buildVenueChangedPredicate(rows: readonly VenueRow[]): SQL {
  const col = (pick: (row: VenueRow) => string) => sql`${sql.param(rows.map(pick))}::text[]`;
  return sql`(
    rd.status <> 'finished' AND rd.venue_id IN (
      SELECT v.id FROM venues v
      JOIN unnest(
        ${col((r) => r.slug)},
        ${col((r) => r.timezone)},
        ${col((r) => r.status)},
        ${col((r) => r.country)}
      ) AS f(slug, timezone, status, country)
        ON f.slug = v.slug
      WHERE f.timezone <> v.timezone
         OR f.status <> v.status::text
         OR f.country <> v.country::text
    )
  )`;
}

function buildSeasonPredicate(seasons: readonly number[]): SQL {
  const seasonArr = sql`${sql.param([...seasons])}::int[]`;
  return sql`(
    EXISTS (
      SELECT 1 FROM unnest(${seasonArr}) AS y
      WHERE rd.on_date BETWEEN make_date(y, 1, 1) AND make_date(y, 12, 31)
    )
    OR rd.id IN (SELECT race_day_id FROM races WHERE season = ANY(${seasonArr}))
  )`;
}

/**
 * Locks every race day an import may modify in ascending id order before any
 * venue or user lock is acquired, matching booking/status/pricing lock order.
 */
export async function prelockRaceDaysForImportData(
  tdb: Db,
  input: PrelockInput,
): Promise<void> {
  const predicates: SQL[] = [];
  const seasons = [...new Set(input.seasons ?? [])];
  if (seasons.length > 0) predicates.push(buildSeasonPredicate(seasons));
  if (input.venues && input.venues.length > 0) predicates.push(buildVenueChangedPredicate(input.venues));
  if (input.everyRaceDay) predicates.push(sql`TRUE`);
  if (predicates.length === 0) return;

  await tdb.execute(sql`
    SELECT rd.id FROM race_days rd
    WHERE ${sql.join(predicates, sql` OR `)}
    ORDER BY rd.id ASC FOR UPDATE
  `);
}
