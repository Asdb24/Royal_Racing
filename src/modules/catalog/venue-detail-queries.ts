import { asc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { horses, venueEventHorses, venueEvents } from '@/db/schema';

export interface VenueEventHorseLink {
  slug: string;
  name: string;
  nameJa: string | null;
  country: 'US' | 'JP';
  silkPattern: (typeof horses.$inferSelect)['silkPattern'];
  silkColorA: string;
  silkColorB: string;
}

export interface VenueEventItem {
  id: number;
  year: number;
  onDate: string | null;
  kind: 'founding' | 'record' | 'victory' | 'shock' | 'building';
  titleEn: string;
  titleJa: string;
  titleVi: string;
  summaryEn: string;
  summaryJa: string;
  summaryVi: string;
  bodyEn: string;
  bodyJa: string;
  bodyVi: string;
  featured: boolean;
  sourceUrl: string;
  horses: VenueEventHorseLink[];
}

export interface VenueUpcomingHeadlineRace {
  seriesId: number;
  nameEn: string;
  nameJa: string | null;
  grade: 'G1' | 'G2' | 'G3' | 'L' | null;
  localGrade: string | null;
  obstacle: boolean;
  pendingGrade: 'G1' | 'G2' | 'G3' | null;
}

export interface VenueUpcomingRaceDay {
  raceDayId: number;
  slug: string;
  onDate: string;
  dateStatus: 'confirmed' | 'tentative';
  status: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
  raceCount: number;
  headlineRace: VenueUpcomingHeadlineRace | null;
  minPriceMinor: number | null;
  currency: 'USD' | 'JPY' | null;
}

interface RawUpcomingRow {
  race_day_id: number | string;
  slug: string;
  on_date: string;
  date_status: 'confirmed' | 'tentative';
  status: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
  race_count: number | string | null;
  headline_series_id: number | string | null;
  headline_name_en: string | null;
  headline_name_ja: string | null;
  headline_grade: 'G1' | 'G2' | 'G3' | 'L' | null;
  headline_local_grade: string | null;
  headline_obstacle: boolean | null;
  headline_pending_grade: 'G1' | 'G2' | 'G3' | null;
  min_price_minor: number | string | null;
  currency: 'USD' | 'JPY' | null;
}

function mapUpcomingRow(row: RawUpcomingRow): VenueUpcomingRaceDay {
  const headlineRace: VenueUpcomingHeadlineRace | null =
    row.headline_name_en && row.headline_series_id !== null
      ? {
          seriesId: Number(row.headline_series_id),
          nameEn: row.headline_name_en,
          nameJa: row.headline_name_ja ?? null,
          grade: row.headline_grade,
          localGrade: row.headline_local_grade ?? null,
          obstacle: Boolean(row.headline_obstacle),
          pendingGrade: row.headline_pending_grade ?? null,
        }
      : null;

  return {
    raceDayId: Number(row.race_day_id),
    slug: row.slug,
    onDate: String(row.on_date).slice(0, 10),
    dateStatus: row.date_status,
    status: row.status,
    raceCount: Number(row.race_count ?? 0),
    headlineRace,
    minPriceMinor:
      row.min_price_minor === null || row.min_price_minor === undefined
        ? null
        : Number(row.min_price_minor),
    currency: row.currency ?? null,
  };
}

function extractRows(result: unknown): RawUpcomingRow[] {
  if (result && typeof result === 'object' && 'rows' in result && Array.isArray(result.rows)) {
    return result.rows as RawUpcomingRow[];
  }
  return [];
}

function buildUpcomingRaceDaysQuery(venueId: number, timezone: string, nowIso: string) {
  return sql`
    WITH upcoming AS (
      SELECT rd.id, rd.slug, rd.on_date::text AS on_date, rd.date_status, rd.status
      FROM race_days rd
      WHERE rd.venue_id = ${venueId}
        AND rd.status <> 'draft'
        AND rd.on_date >= (${nowIso}::timestamptz AT TIME ZONE ${timezone})::date
      ORDER BY rd.on_date ASC, rd.slug ASC
      LIMIT 20
    )
    SELECT
      u.id AS race_day_id,
      u.slug,
      u.on_date,
      u.date_status,
      u.status,
      COALESCE(rc.race_count, 0)::int AS race_count,
      top_r.series_id AS headline_series_id,
      top_r.name_en AS headline_name_en,
      top_r.name_ja AS headline_name_ja,
      top_r.grade AS headline_grade,
      top_r.local_grade AS headline_local_grade,
      top_r.obstacle AS headline_obstacle,
      top_r.pending_grade AS headline_pending_grade,
      sp.min_price_minor,
      sp.currency
    FROM upcoming u
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS race_count
      FROM races r
      WHERE r.race_day_id = u.id
    ) rc ON true
    LEFT JOIN LATERAL (
      SELECT rs.id AS series_id, rs.name_en, rs.name_ja, r.grade, r.local_grade, r.obstacle, r.pending_grade
      FROM races r
      INNER JOIN race_series rs ON rs.id = r.series_id
      WHERE r.race_day_id = u.id
      ORDER BY
        CASE r.grade WHEN 'G1' THEN 1 WHEN 'G2' THEN 2 WHEN 'G3' THEN 3 WHEN 'L' THEN 4 ELSE 5 END ASC,
        r.obstacle ASC,
        rs.slug ASC,
        r.id ASC
      LIMIT 1
    ) top_r ON true
    LEFT JOIN LATERAL (
      SELECT rds.price_minor::int AS min_price_minor, rds.currency::text AS currency
      FROM race_day_stands rds
      WHERE rds.race_day_id = u.id
      ORDER BY rds.price_minor ASC, rds.stand_id ASC
      LIMIT 1
    ) sp ON true
    ORDER BY u.on_date ASC, u.slug ASC
  `;
}

export async function loadVenueUpcomingRaceDays(
  db: Db,
  venueId: number,
  timezone: string,
  nowIso: string,
): Promise<VenueUpcomingRaceDay[]> {
  const result = await db.execute(buildUpcomingRaceDaysQuery(venueId, timezone, nowIso));
  return extractRows(result).map(mapUpcomingRow);
}

async function loadEventHorsesMap(
  db: Db,
  eventIds: readonly number[],
): Promise<Map<number, VenueEventHorseLink[]>> {
  const horsesByEvent = new Map<number, VenueEventHorseLink[]>();
  if (eventIds.length === 0) return horsesByEvent;
  const links = await db
    .select({
      eventId: venueEventHorses.eventId,
      slug: horses.slug,
      name: horses.name,
      nameJa: horses.nameJa,
      country: horses.country,
      silkPattern: horses.silkPattern,
      silkColorA: horses.silkColorA,
      silkColorB: horses.silkColorB,
    })
    .from(venueEventHorses)
    .innerJoin(horses, eq(venueEventHorses.horseId, horses.id))
    .where(inArray(venueEventHorses.eventId, [...eventIds]))
    .orderBy(asc(horses.name), asc(horses.slug));
  for (const link of links) {
    const list = horsesByEvent.get(link.eventId) ?? [];
    list.push({
      slug: link.slug,
      name: link.name,
      nameJa: link.nameJa,
      country: link.country,
      silkPattern: link.silkPattern,
      silkColorA: link.silkColorA,
      silkColorB: link.silkColorB,
    });
    horsesByEvent.set(link.eventId, list);
  }
  return horsesByEvent;
}

export async function loadVenueEvents(db: Db, venueId: number): Promise<VenueEventItem[]> {
  const rawEvents = await db
    .select()
    .from(venueEvents)
    .where(eq(venueEvents.venueId, venueId))
    .orderBy(
      asc(venueEvents.year),
      sql`${venueEvents.onDate} ASC NULLS LAST`,
      asc(venueEvents.id),
    );
  const horsesByEvent = await loadEventHorsesMap(db, rawEvents.map((e) => e.id));
  return rawEvents.map((e) => ({
    id: e.id, year: e.year, onDate: e.onDate, kind: e.kind,
    titleEn: e.titleEn, titleJa: e.titleJa, titleVi: e.titleVi,
    summaryEn: e.summaryEn, summaryJa: e.summaryJa, summaryVi: e.summaryVi,
    bodyEn: e.bodyEn, bodyJa: e.bodyJa, bodyVi: e.bodyVi,
    featured: e.featured, sourceUrl: e.sourceUrl,
    horses: horsesByEvent.get(e.id) ?? [],
  }));
}
