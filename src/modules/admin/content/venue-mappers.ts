import type { venues } from '@/db/schema';
import { normalizeSearchText } from '@/db/text';
import type { VenueRow } from '@/importer/rows';
import type { AdminVenueRow } from './types';

export function toVenueComparable(v: AdminVenueRow | VenueRow): Record<string, unknown> {
  if ('nameEn' in v) {
    return {
      nameEn: v.nameEn, nameJa: v.nameJa, country: v.country, region: v.region,
      timezone: v.timezone, lat: v.lat, lng: v.lng, surface: v.surface,
      direction: v.direction, disciplines: v.disciplines, organiser: v.organiser,
      status: v.status, circumferenceM: v.circumferenceM, sourceUrl: v.sourceUrl,
    };
  }
  return {
    nameEn: v.name_en, nameJa: v.name_ja, country: v.country, region: v.region,
    timezone: v.timezone, lat: v.lat, lng: v.lng, surface: v.surface,
    direction: v.direction, disciplines: v.discipline, organiser: v.organiser,
    status: v.status, circumferenceM: v.circumference_m, sourceUrl: v.source_url,
  };
}

export function normalizeParsedVenue(v: VenueRow): VenueRow {
  const nameJa = v.name_ja === null ? null : normalizeSearchText(v.name_ja);
  return {
    ...v,
    name_en: normalizeSearchText(v.name_en),
    name_ja: nameJa && nameJa.length > 0 ? nameJa : null,
    region: normalizeSearchText(v.region),
  };
}

export function toVenueRowValues(r: VenueRow) {
  return {
    slug: r.slug, nameEn: r.name_en, nameJa: r.name_ja, country: r.country,
    region: r.region, timezone: r.timezone, lat: r.lat, lng: r.lng,
    surface: r.surface, direction: r.direction, disciplines: r.discipline,
    organiser: r.organiser, status: r.status, circumferenceM: r.circumference_m,
    sourceUrl: r.source_url,
  };
}

export function buildVenueRowFromDb(row: typeof venues.$inferSelect): AdminVenueRow {
  return {
    id: row.id, slug: row.slug, nameEn: row.nameEn, nameJa: row.nameJa,
    country: row.country, region: row.region, timezone: row.timezone,
    lat: row.lat, lng: row.lng, surface: row.surface, direction: row.direction,
    disciplines: row.disciplines, organiser: row.organiser, status: row.status,
    circumferenceM: row.circumferenceM, sourceUrl: row.sourceUrl,
    version: row.version, editedByAdminAt: row.editedByAdminAt,
  };
}
