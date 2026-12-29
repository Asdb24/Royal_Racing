import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import type { LoadedImportData } from '@/importer/types';
import { getDatasetMeta, type ImportDatasetType } from './datasets';

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

async function queryDigestPart(db: Db, label: string, query: ReturnType<typeof sql>): Promise<string> {
  const rows = await queryRows<{ h: string }>(db, query);
  return `${label}:${rows[0]?.h ?? 'empty'}`;
}

async function seasonDigestParts(
  db: Db,
  sourceGroup: string,
  season: number,
  data: LoadedImportData,
): Promise<string[]> {
  const fileVenues = [...new Set(data.seasonFiles.flatMap((file) => file.rows.map((row) => row.data.venue_slug)))];
  return [
    await queryDigestPart(db, 'races', sql`
      SELECT md5(COALESCE(string_agg(concat_ws('|', r.id, rs.slug, rs.name_en, COALESCE(rs.name_ja, ''), rd.id, v.slug, rd.on_date, r.date_status, COALESCE(r.grade::text, ''), COALESCE(r.pending_grade::text, ''), COALESCE(r.local_grade, ''), r.surface, r.distance_m, r.obstacle, COALESCE(r.starts_at::text, ''), r.source_url), E'\n' ORDER BY r.id), '')) AS h
      FROM races r JOIN race_series rs ON rs.id = r.series_id JOIN race_days rd ON rd.id = r.race_day_id JOIN venues v ON v.id = rd.venue_id
      WHERE r.season = ${season} AND r.source_group = ${sourceGroup}::source_group
    `),
    await queryDigestPart(db, 'venues_ref', sql`
      SELECT md5(COALESCE(string_agg(concat_ws('|', id, slug, timezone, status, array_to_string(disciplines, ';'), version), E'\n' ORDER BY id), '')) AS h FROM venues
      WHERE slug = ANY(${sql.param(fileVenues)}::text[])
        OR id IN (
          SELECT rd.venue_id FROM races r JOIN race_days rd ON rd.id = r.race_day_id
          WHERE r.season = ${season} AND r.source_group = ${sourceGroup}::source_group
        )
    `),
  ];
}

/** Everything the preview of this file was worked out from. Edits elsewhere do not make it out of date. */
export async function computeDatasetStateHash(
  db: Db,
  type: ImportDatasetType,
  season: number | undefined,
  data: LoadedImportData,
): Promise<string> {
  const meta = getDatasetMeta(type);
  const parts: string[] = [`type:${type}`, `season:${season ?? ''}`];
  if (meta.requiresSeason && meta.sourceGroup && season !== undefined) {
    parts.push(...(await seasonDigestParts(db, meta.sourceGroup, season, data)));
  } else if (type === 'venues') {
    parts.push(await queryDigestPart(db, 'venues', sql`
      SELECT md5(COALESCE(string_agg(concat_ws('|', id, slug, name_en, COALESCE(name_ja, ''), country, region, timezone, lat, lng, array_to_string(surface, ';'), direction, array_to_string(disciplines, ';'), organiser, status, COALESCE(circumference_m::text, ''), source_url, version, COALESCE(edited_by_admin_at::text, '')), E'\n' ORDER BY id), '')) AS h FROM venues
    `));
    parts.push(await queryDigestPart(db, 'days_ref', sql`
      SELECT md5(COALESCE(string_agg(concat_ws('|', id, venue_id, status, on_date), E'\n' ORDER BY id), '')) AS h FROM race_days
    `));
    parts.push(await queryDigestPart(db, 'stands_price_ref', sql`
      SELECT md5(COALESCE(string_agg(concat_ws('|', race_day_id, stand_id, price_minor, currency), E'\n' ORDER BY race_day_id, stand_id), '')) AS h FROM race_day_stands
    `));
  } else if (type === 'horses') {
    parts.push(await queryDigestPart(db, 'horses', sql`
      SELECT md5(COALESCE(string_agg(concat_ws('|', id, slug, name, COALESCE(name_ja, ''), country, foaled_year, sex, starts, wins, record_as_of, active, legend, silk_pattern, silk_color_a, silk_color_b, source_url, version, COALESCE(edited_by_admin_at::text, '')), E'\n' ORDER BY id), '')) AS h FROM horses
    `));
  } else if (type === 'jockeys') {
    parts.push(await queryDigestPart(db, 'jockeys', sql`
      SELECT md5(COALESCE(string_agg(concat_ws('|', id, slug, name, COALESCE(name_ja, ''), country, note_en, note_ja, note_vi, source_url, version, COALESCE(edited_by_admin_at::text, '')), E'\n' ORDER BY id), '')) AS h FROM jockeys
    `));
  } else if (type === 'venue-events-jp' || type === 'venue-events-us') {
    const country = type === 'venue-events-us' ? 'US' : 'JP';
    parts.push(await queryDigestPart(db, 'events', sql`
      SELECT md5(COALESCE(string_agg(concat_ws('|', ve.id, ve.venue_id, ve.year, COALESCE(ve.on_date::text, ''), ve.kind, ve.title_en, ve.title_ja, ve.title_vi, ve.summary_en, ve.summary_ja, ve.summary_vi, ve.body_en, ve.body_ja, ve.body_vi, ve.featured, ve.source_url, ve.version, COALESCE(ve.edited_by_admin_at::text, '')), E'\n' ORDER BY ve.id), '')) AS h
      FROM venue_events ve JOIN venues v ON v.id = ve.venue_id WHERE v.country = ${country}::country
    `));
    parts.push(await queryDigestPart(db, 'event_horses', sql`
      SELECT md5(COALESCE(string_agg(concat_ws('|', veh.event_id, veh.horse_id), E'\n' ORDER BY veh.event_id, veh.horse_id), '')) AS h
      FROM venue_event_horses veh JOIN venue_events ve ON ve.id = veh.event_id JOIN venues v ON v.id = ve.venue_id WHERE v.country = ${country}::country
    `));
  } else if (type === 'horse-titles') {
    parts.push(await queryDigestPart(db, 'horse_titles', sql`
      SELECT md5(COALESCE(string_agg(concat_ws('|', id, horse_id, title_en, title_ja, title_vi, year), E'\n' ORDER BY id), '')) AS h FROM horse_titles
    `));
  } else if (type === 'horse-jockeys') {
    parts.push(await queryDigestPart(db, 'horse_jockeys', sql`
      SELECT md5(COALESCE(string_agg(concat_ws('|', horse_id, jockey_id), E'\n' ORDER BY horse_id, jockey_id), '')) AS h FROM horse_jockeys
    `));
  } else if (type === 'race-series') {
    parts.push(await queryDigestPart(db, 'race_series', sql`
      SELECT md5(COALESCE(string_agg(concat_ws('|', id, slug, COALESCE(featured_rank::text, ''), COALESCE(date_rule::text, ''), COALESCE(anchor_series_id::text, ''), COALESCE(source_url, '')), E'\n' ORDER BY id), '')) AS h FROM race_series
    `));
  }
  return sha256Hex(parts.join('\n'));
}
