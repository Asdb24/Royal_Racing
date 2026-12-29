import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import type { LoadedImportData } from '@/importer/types';
import { getDatasetMeta, type ImportDatasetType } from './datasets';
import { seasonStateParts } from './season-state';
import { digestRows, isoDate, utcTimestamp } from './state-digest';
import { referencedPeople, referencedVenues, venueStateParts } from './venue-state';

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

async function venueEventParts(db: Db, country: 'JP' | 'US', data: LoadedImportData): Promise<string[]> {
  const rows = data.venueEventFiles.flatMap((file) => file.rows.map((row) => row.data));
  const ofCountry = sql`venue_events e JOIN venues v ON v.id = e.venue_id AND v.country = ${country}::country`;
  return [
    await digestRows(db, 'events', {
      columns: sql`e.id, e.venue_id, e.year, ${isoDate(sql`e.on_date`)}, e.kind, e.title_en, e.title_ja, e.title_vi, e.summary_en, e.summary_ja, e.summary_vi,
        e.body_en, e.body_ja, e.body_vi, e.featured, e.source_url, e.version, ${utcTimestamp(sql`e.edited_by_admin_at`)}`,
      from: ofCountry,
      orderBy: sql`e.id`,
    }),
    await digestRows(db, 'event_horses', {
      columns: sql`eh.event_id, eh.horse_id`,
      from: sql`venue_event_horses eh JOIN ${ofCountry} ON e.id = eh.event_id`,
      orderBy: sql`eh.event_id, eh.horse_id`,
    }),
    await referencedVenues(db, rows.map((r) => r.venue_slug)),
    await referencedPeople(db, 'horses', rows.flatMap((r) => r.horse_slugs)),
  ];
}

async function catalogParts(db: Db, type: ImportDatasetType, data: LoadedImportData): Promise<string[]> {
  switch (type) {
    case 'horses':
      return [await digestRows(db, 'horses', {
        columns: sql`h.id, h.slug, h.name, h.name_ja, h.country, h.foaled_year, h.sex, h.starts, h.wins, ${isoDate(sql`h.record_as_of`)}, h.active, h.legend,
          h.silk_pattern, h.silk_color_a, h.silk_color_b, h.source_url, h.version, ${utcTimestamp(sql`h.edited_by_admin_at`)}`,
        from: sql`horses h`,
        orderBy: sql`h.id`,
      })];
    case 'jockeys':
      return [await digestRows(db, 'jockeys', {
        columns: sql`j.id, j.slug, j.name, j.name_ja, j.country, j.note_en, j.note_ja, j.note_vi, j.source_url, j.version, ${utcTimestamp(sql`j.edited_by_admin_at`)}`,
        from: sql`jockeys j`,
        orderBy: sql`j.id`,
      })];
    case 'horse-titles':
      return [
        await digestRows(db, 'horse_titles', {
          columns: sql`t.id, t.horse_id, t.title_en, t.title_ja, t.title_vi, t.year`,
          from: sql`horse_titles t`,
          orderBy: sql`t.id`,
        }),
        await referencedPeople(db, 'horses', (data.horseTitles ?? []).map((row) => row.data.horse_slug)),
      ];
    case 'horse-jockeys':
      return [
        await digestRows(db, 'horse_jockeys', {
          columns: sql`hj.horse_id, hj.jockey_id`,
          from: sql`horse_jockeys hj`,
          orderBy: sql`hj.horse_id, hj.jockey_id`,
        }),
        await referencedPeople(db, 'horses', (data.horseJockeys ?? []).map((row) => row.data.horse_slug)),
        await referencedPeople(db, 'jockeys', (data.horseJockeys ?? []).map((row) => row.data.jockey_slug)),
      ];
    case 'race-series':
      return [await digestRows(db, 'race_series', {
        columns: sql`rs.id, rs.slug, rs.featured_rank, rs.date_rule, rs.anchor_series_id, rs.source_url`,
        from: sql`race_series rs`,
        orderBy: sql`rs.id`,
      })];
    case 'venue-events-jp':
      return venueEventParts(db, 'JP', data);
    case 'venue-events-us':
      return venueEventParts(db, 'US', data);
    default:
      throw new Error(`No state digest for ${type}`);
  }
}

/** Everything the preview of this file was worked out from. Edits elsewhere do not make it out of date. */
export async function computeDatasetStateHash(
  db: Db,
  type: ImportDatasetType,
  season: number | undefined,
  data: LoadedImportData,
  nowIso: string,
): Promise<string> {
  const { sourceGroup } = getDatasetMeta(type);
  let parts: string[];
  if (sourceGroup && season !== undefined) parts = await seasonStateParts(db, sourceGroup, season, data, nowIso);
  else if (type === 'venues') parts = await venueStateParts(db, data, nowIso);
  else parts = await catalogParts(db, type, data);
  return sha256Hex([`type:${type}`, `season:${season ?? ''}`, ...parts].join('\n'));
}
