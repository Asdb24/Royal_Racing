import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import type { VenueRow } from '@/importer/rows';
import { getDatasetMeta, isImportDatasetType } from './datasets';
import { parseCsvUploadBytes } from './parse-upload';

async function lockSeasonRaceDays(tdb: Db, season: number): Promise<void> {
  await tdb.execute(sql`
    SELECT id FROM race_days
    WHERE on_date BETWEEN make_date(${season}::int, 1, 1) AND make_date(${season}::int, 12, 31)
      OR id IN (SELECT race_day_id FROM races WHERE season = ${season}::int)
    ORDER BY id FOR UPDATE
  `);
}

/** A new time zone moves the race days of a racecourse and a new status depends on them. */
async function lockRaceDaysOfChangedVenues(tdb: Db, rows: readonly VenueRow[]): Promise<void> {
  const column = (pick: (row: VenueRow) => string) => sql`${sql.param(rows.map(pick))}::text[]`;
  await tdb.execute(sql`
    SELECT rd.id FROM race_days rd
    WHERE rd.status <> 'finished' AND rd.venue_id IN (
      SELECT v.id FROM venues v
      JOIN unnest(${column((r) => r.slug)}, ${column((r) => r.timezone)}, ${column((r) => r.status)}) AS f(slug, timezone, status)
        ON f.slug = v.slug
      WHERE f.timezone <> v.timezone OR f.status <> v.status::text
    )
    ORDER BY rd.id FOR UPDATE
  `);
}

/** Bookings lock the race day before the user, so an import takes every race day it may write first. */
export async function prelockRaceDaysForImport(tdb: Db, token: string): Promise<void> {
  const [preview] = await queryRows<{ dataset_type: string; season: number | null; csv_content: string | null }>(
    tdb,
    sql`SELECT dataset_type, season, csv_content FROM import_previews WHERE token = ${token}`,
  );
  if (!preview?.csv_content || !isImportDatasetType(preview.dataset_type)) return;
  if (getDatasetMeta(preview.dataset_type).requiresSeason) {
    if (preview.season !== null) await lockSeasonRaceDays(tdb, preview.season);
    return;
  }
  if (preview.dataset_type !== 'venues') return;
  const parsed = parseCsvUploadBytes(Buffer.from(preview.csv_content, 'utf8'), 'venues');
  if (parsed.ok) await lockRaceDaysOfChangedVenues(tdb, (parsed.data.venues ?? []).map((row) => row.data));
}
