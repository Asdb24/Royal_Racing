import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import type { SourceGroup } from '@/importer/rows';
import type { LoadedImportData } from '@/importer/types';
import { digestRows, isoDate, textArray, utcTimestamp } from './state-digest';

/**
 * The race days a season file can touch: the ones it names, the ones its races
 * are on now, and the ones that hold a race of its group, which it may retire.
 */
function affectedRaceDays(sourceGroup: SourceGroup, season: number, data: LoadedImportData) {
  const rows = data.seasonFiles.flatMap((file) => file.rows.map((row) => row.data));
  return sql`(
    SELECT rd.id FROM race_days rd JOIN venues v ON v.id = rd.venue_id
    WHERE concat(v.slug, '|', ${isoDate(sql`rd.on_date`)}) = ANY(${textArray(rows.map((r) => `${r.venue_slug}|${r.on_date}`))})
    UNION
    SELECT r.race_day_id FROM races r JOIN race_series rs ON rs.id = r.series_id
    WHERE r.season = ${season}::int
      AND (r.source_group = ${sourceGroup}::source_group OR rs.slug = ANY(${textArray(rows.map((r) => r.slug))}))
  )`;
}

/** Edits to other racecourses and race days do not make the preview of a season file out of date. */
export async function seasonStateParts(
  db: Db,
  sourceGroup: SourceGroup,
  season: number,
  data: LoadedImportData,
  nowIso: string,
): Promise<string[]> {
  const days = affectedRaceDays(sourceGroup, season, data);
  const fileRows = data.seasonFiles.flatMap((file) => file.rows.map((row) => row.data));
  return [
    await digestRows(db, 'days', {
      // A day that is over keeps its times, so passing midnight counts as a change.
      columns: sql`rd.id, v.slug, ${isoDate(sql`rd.on_date`)}, rd.status, rd.date_status, ${utcTimestamp(sql`rd.first_race_at`)}, rd.time_estimated,
        rd.on_date < (${nowIso}::timestamptz AT TIME ZONE v.timezone)::date`,
      from: sql`race_days rd JOIN venues v ON v.id = rd.venue_id WHERE rd.id IN ${days}`,
      orderBy: sql`rd.id`,
    }),
    // Every group: a race belongs to one group at a time, and a day follows all its races.
    await digestRows(db, 'races', {
      columns: sql`r.id, r.series_id, r.race_day_id, r.season, r.source_group, r.date_status, r.grade, r.pending_grade,
        r.local_grade, r.discipline, r.surface, r.distance_m, r.obstacle, ${utcTimestamp(sql`r.starts_at`)}, r.source_url`,
      from: sql`races r WHERE r.race_day_id IN ${days}`,
      orderBy: sql`r.id`,
    }),
    await digestRows(db, 'series', {
      columns: sql`rs.id, rs.slug, rs.name_en, rs.name_ja, rs.featured_rank, rs.date_rule, rs.anchor_series_id`,
      from: sql`race_series rs
        WHERE rs.slug = ANY(${textArray(fileRows.map((r) => r.slug))})
          OR rs.id IN (SELECT r.series_id FROM races r WHERE r.race_day_id IN ${days})`,
      orderBy: sql`rs.id`,
    }),
    await digestRows(db, 'venues', {
      columns: sql`v.id, v.slug, v.version`,
      from: sql`venues v
        WHERE v.slug = ANY(${textArray(fileRows.map((r) => r.venue_slug))})
          OR v.id IN (SELECT rd.venue_id FROM race_days rd WHERE rd.id IN ${days})`,
      orderBy: sql`v.id`,
    }),
    await digestRows(db, 'refund_policy', {
      columns: sql`s.key, s.value`,
      from: sql`settings s WHERE s.key = 'refund_policy'`,
      orderBy: sql`s.key`,
    }),
  ];
}
