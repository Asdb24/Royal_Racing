import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import type { LoadedImportData } from '@/importer/types';
import { digestRows, isoDate, textArray, utcTimestamp } from './state-digest';

/**
 * The racecourses whose race days matter to this file: it moves their clock,
 * their country or their status, or it no longer lists them.
 */
function affectedVenues(data: LoadedImportData) {
  const rows = (data.venues ?? []).map((row) => row.data);
  const file = sql`unnest(
    ${sql.param(rows.map((r) => r.slug))}::text[], ${sql.param(rows.map((r) => r.timezone))}::text[],
    ${sql.param(rows.map((r) => r.status))}::text[], ${sql.param(rows.map((r) => r.country))}::text[]
  ) AS f(slug, timezone, status, country)`;
  return sql`(
    SELECT v.id, v.timezone AS old_timezone, COALESCE(f.timezone, v.timezone) AS new_timezone
    FROM venues v LEFT JOIN ${file} ON f.slug = v.slug
    WHERE f.slug IS NULL OR f.timezone <> v.timezone OR f.status <> v.status::text OR f.country <> v.country::text
  )`;
}

export async function venueStateParts(db: Db, data: LoadedImportData, nowIso: string): Promise<string[]> {
  const affected = affectedVenues(data);
  const today = (zone: 'old_timezone' | 'new_timezone') =>
    sql`(${nowIso}::timestamptz AT TIME ZONE a.${sql.raw(zone)})::date`;
  return [
    await digestRows(db, 'venues', {
      columns: sql`v.id, v.slug, v.version, ${utcTimestamp(sql`v.edited_by_admin_at`)}, v.name_en, v.name_ja, v.country, v.region, v.timezone, v.lat, v.lng,
        v.surface, v.direction, v.disciplines, v.organiser, v.status, v.circumference_m, v.source_url`,
      from: sql`venues v`,
      orderBy: sql`v.id`,
    }),
    await digestRows(db, 'days', {
      columns: sql`rd.id, rd.status, ${isoDate(sql`rd.on_date`)}, ${utcTimestamp(sql`rd.first_race_at`)}, rd.time_estimated,
        rd.on_date < LEAST(${today('old_timezone')}, ${today('new_timezone')})`,
      from: sql`race_days rd JOIN ${affected} a ON a.id = rd.venue_id`,
      orderBy: sql`rd.id`,
    }),
    await digestRows(db, 'starts', {
      columns: sql`r.id, ${utcTimestamp(sql`r.starts_at`)}`,
      from: sql`races r JOIN race_days rd ON rd.id = r.race_day_id JOIN ${affected} a ON a.id = rd.venue_id`,
      orderBy: sql`r.id`,
    }),
    await digestRows(db, 'prices', {
      columns: sql`p.race_day_id, p.stand_id, p.currency`,
      from: sql`race_day_stands p JOIN race_days rd ON rd.id = p.race_day_id JOIN ${affected} a ON a.id = rd.venue_id`,
      orderBy: sql`p.race_day_id, p.stand_id`,
    }),
    await digestRows(db, 'events', {
      columns: sql`e.id, e.venue_id`,
      from: sql`venue_events e JOIN ${affected} a ON a.id = e.venue_id`,
      orderBy: sql`e.id`,
    }),
  ];
}

/** Only what a file refers to by name: an edit to another racecourse, horse or jockey changes nothing for it. */
export function referencedVenues(db: Db, slugs: Iterable<string>): Promise<string> {
  return digestRows(db, 'venues_ref', {
    columns: sql`v.id, v.slug, v.country`,
    from: sql`venues v WHERE v.slug = ANY(${textArray(slugs)})`,
    orderBy: sql`v.id`,
  });
}

export function referencedPeople(db: Db, table: 'horses' | 'jockeys', slugs: Iterable<string>): Promise<string> {
  return digestRows(db, `${table}_ref`, {
    columns: sql`p.id, p.slug`,
    from: sql`${sql.raw(table)} p WHERE p.slug = ANY(${textArray(slugs)})`,
    orderBy: sql`p.id`,
  });
}
