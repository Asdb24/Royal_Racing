import { and, asc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db/client';
import {
  raceDays,
  raceDayStands,
  raceSeries,
  races,
  stands,
  venues,
} from '@/db/schema';
import {
  escapeLikePattern,
  type Country,
  type Grade,
  type SeasonFilters,
  type Surface,
} from './filters';

const PAGE_SIZE = 24;

const FEATURED_RACE_SLUGS = [
  'kentucky-derby',
  'tokyo-yushun',
  'belmont-stakes',
  'arima-kinen',
] as const;

export interface RaceListItem {
  id: number;
  slug: string;
  nameEn: string;
  nameJa: string | null;
  season: number;
  raceDaySlug: string;
  venueSlug: string;
  venueNameEn: string;
  venueNameJa: string | null;
  country: Country;
  region: string;
  timezone: string;
  onDate: string;
  startsAt: Date | null;
  dateStatus: 'confirmed' | 'tentative';
  raceDayDateStatus: 'confirmed' | 'tentative';
  grade: Grade;
  pendingGrade: 'G1' | 'G2' | 'G3' | null;
  surface: Surface;
  distanceM: number;
  obstacle: boolean;
}

export interface RaceListResult {
  items: RaceListItem[];
  total: number;
  page: number;
  pages: number;
}

export interface RaceDayStandPrice {
  standId: number;
  code: 'bend' | 'main' | 'finish' | 'standing';
  kind: 'reserved' | 'general';
  capacity: number;
  covered: boolean;
  trackView: string;
  priceMinor: number;
  currency: 'USD' | 'JPY';
}

export interface FeaturedRaceDay {
  raceSlug: string;
  raceNameEn: string;
  raceNameJa: string | null;
  grade: Grade;
  surface: Surface;
  distanceM: number;
  dateStatus: 'confirmed' | 'tentative';
  raceDaySlug: string;
  onDate: string;
  firstRaceAt: Date;
  timeEstimated: boolean;
  raceDayDateStatus: 'confirmed' | 'tentative';
  status: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
  venue: {
    slug: string;
    nameEn: string;
    nameJa: string | null;
    country: Country;
    region: string;
    timezone: string;
    surface: Array<'dirt' | 'turf' | 'synthetic'>;
    direction: 'left' | 'right' | 'straight';
  };
  stands: RaceDayStandPrice[];
}

export interface RaceDayDetail {
  id: number;
  slug: string;
  onDate: string;
  firstRaceAt: Date;
  timeEstimated: boolean;
  status: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
  dateStatus: 'confirmed' | 'tentative';
  venue: {
    id: number;
    slug: string;
    nameEn: string;
    nameJa: string | null;
    country: Country;
    region: string;
    timezone: string;
    lat: number;
    lng: number;
    surface: Array<'dirt' | 'turf' | 'synthetic'>;
    direction: 'left' | 'right' | 'straight';
    discipline: 'gallop' | 'harness' | 'banei';
    organiser: 'JRA' | 'NAR' | 'US';
    status: 'active' | 'seasonal' | 'suspended' | 'closed';
    circumferenceM: number | null;
  };
  races: Array<{
    id: number;
    slug: string;
    nameEn: string;
    nameJa: string | null;
    season: number;
    startsAt: Date | null;
    dateStatus: 'confirmed' | 'tentative';
    grade: Grade;
    pendingGrade: 'G1' | 'G2' | 'G3' | null;
    surface: Surface;
    distanceM: number;
    obstacle: boolean;
    sourceUrl: string;
  }>;
  stands: RaceDayStandPrice[];
}

const gradeRankSql = sql`CASE ${races.grade} WHEN 'G1' THEN 1 WHEN 'G2' THEN 2 WHEN 'G3' THEN 3 ELSE 4 END`;
const standOrderSql = sql`CASE ${stands.code} WHEN 'bend' THEN 1 WHEN 'main' THEN 2 WHEN 'finish' THEN 3 ELSE 4 END`;

export async function listRaces(
  db: Db,
  filters: SeasonFilters,
  opts?: { now?: Date },
): Promise<RaceListResult> {
  const conditions: SQL[] = [];

  if (filters.country) {
    conditions.push(eq(venues.country, filters.country));
  }
  if (filters.region) {
    conditions.push(sql`lower(${venues.region}) = lower(${filters.region})`);
  }
  if (filters.grade) {
    conditions.push(eq(races.grade, filters.grade));
  }
  if (filters.surface) {
    conditions.push(eq(races.surface, filters.surface));
  }
  if (filters.month !== undefined) {
    conditions.push(sql`EXTRACT(MONTH FROM ${raceDays.onDate})::int = ${filters.month}`);
  } else {
    const nowIso = (opts?.now ?? new Date()).toISOString();
    conditions.push(
      sql`${raceDays.onDate} >= (${nowIso}::timestamptz AT TIME ZONE ${venues.timezone})::date`,
    );
  }
  if (filters.q) {
    const pattern = `%${escapeLikePattern(filters.q)}%`;
    conditions.push(
      or(
        sql`${raceSeries.nameEn} ILIKE ${pattern} ESCAPE '\\'`,
        sql`coalesce(${raceSeries.nameJa}, '') ILIKE ${pattern} ESCAPE '\\'`,
      )!,
    );
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(whereClause);

  const total = countRow?.total ?? 0;
  if (total === 0) {
    return { items: [], total: 0, page: 1, pages: 1 };
  }

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const requestedPage = Number.isInteger(filters.page) && filters.page >= 1 ? filters.page : 1;
  const page = Math.min(requestedPage, pages);
  const offset = (page - 1) * PAGE_SIZE;

  const items = await db
    .select({
      id: races.id,
      slug: raceSeries.slug,
      nameEn: raceSeries.nameEn,
      nameJa: raceSeries.nameJa,
      season: races.season,
      raceDaySlug: raceDays.slug,
      venueSlug: venues.slug,
      venueNameEn: venues.nameEn,
      venueNameJa: venues.nameJa,
      country: venues.country,
      region: venues.region,
      timezone: venues.timezone,
      onDate: raceDays.onDate,
      startsAt: races.startsAt,
      dateStatus: races.dateStatus,
      raceDayDateStatus: raceDays.dateStatus,
      grade: races.grade,
      pendingGrade: races.pendingGrade,
      surface: races.surface,
      distanceM: races.distanceM,
      obstacle: races.obstacle,
    })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(whereClause)
    .orderBy(asc(raceDays.onDate), gradeRankSql, asc(raceSeries.slug))
    .limit(PAGE_SIZE)
    .offset(offset);

  return { items, total, page, pages };
}

export async function listFeaturedRaceDays(
  db: Db,
  opts?: { now?: Date },
): Promise<FeaturedRaceDay[]> {
  const nowIso = (opts?.now ?? new Date()).toISOString();

  const rows = await db
    .select({
      raceSlug: raceSeries.slug,
      raceNameEn: raceSeries.nameEn,
      raceNameJa: raceSeries.nameJa,
      grade: races.grade,
      surface: races.surface,
      distanceM: races.distanceM,
      dateStatus: races.dateStatus,
      raceDayId: raceDays.id,
      raceDaySlug: raceDays.slug,
      onDate: raceDays.onDate,
      firstRaceAt: raceDays.firstRaceAt,
      timeEstimated: raceDays.timeEstimated,
      raceDayDateStatus: raceDays.dateStatus,
      status: raceDays.status,
      venueSlug: venues.slug,
      venueNameEn: venues.nameEn,
      venueNameJa: venues.nameJa,
      country: venues.country,
      region: venues.region,
      timezone: venues.timezone,
      venueSurface: venues.surface,
      direction: venues.direction,
    })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(
      and(
        inArray(raceSeries.slug, [...FEATURED_RACE_SLUGS]),
        sql`${raceDays.onDate} >= (${nowIso}::timestamptz AT TIME ZONE ${venues.timezone})::date`,
      ),
    )
    .orderBy(asc(raceDays.onDate), asc(raceSeries.slug));

  const seen = new Set<string>();
  const picked: typeof rows = [];
  for (const row of rows) {
    if (seen.has(row.raceSlug)) continue;
    seen.add(row.raceSlug);
    picked.push(row);
  }

  if (picked.length === 0) {
    return [];
  }

  const dayIds = [...new Set(picked.map((p) => p.raceDayId))];
  const standRows = await db
    .select({
      raceDayId: raceDayStands.raceDayId,
      standId: stands.id,
      code: stands.code,
      kind: stands.kind,
      capacity: stands.capacity,
      covered: stands.covered,
      trackView: stands.trackView,
      priceMinor: raceDayStands.priceMinor,
      currency: raceDayStands.currency,
    })
    .from(raceDayStands)
    .innerJoin(stands, eq(raceDayStands.standId, stands.id))
    .where(inArray(raceDayStands.raceDayId, dayIds))
    .orderBy(standOrderSql);

  const standsByDay = new Map<number, RaceDayStandPrice[]>();
  for (const s of standRows) {
    const list = standsByDay.get(s.raceDayId) ?? [];
    list.push({
      standId: s.standId,
      code: s.code,
      kind: s.kind,
      capacity: s.capacity,
      covered: s.covered,
      trackView: s.trackView,
      priceMinor: s.priceMinor,
      currency: s.currency,
    });
    standsByDay.set(s.raceDayId, list);
  }

  return picked.map((row) => ({
    raceSlug: row.raceSlug,
    raceNameEn: row.raceNameEn,
    raceNameJa: row.raceNameJa,
    grade: row.grade,
    surface: row.surface,
    distanceM: row.distanceM,
    dateStatus: row.dateStatus,
    raceDaySlug: row.raceDaySlug,
    onDate: row.onDate,
    firstRaceAt: row.firstRaceAt,
    timeEstimated: row.timeEstimated,
    raceDayDateStatus: row.raceDayDateStatus,
    status: row.status,
    venue: {
      slug: row.venueSlug,
      nameEn: row.venueNameEn,
      nameJa: row.venueNameJa,
      country: row.country,
      region: row.region,
      timezone: row.timezone,
      surface: row.venueSurface,
      direction: row.direction,
    },
    stands: standsByDay.get(row.raceDayId) ?? [],
  }));
}

export async function getRaceDay(db: Db, slug: string): Promise<RaceDayDetail | null> {
  const [dayRow] = await db
    .select({
      id: raceDays.id,
      slug: raceDays.slug,
      onDate: raceDays.onDate,
      firstRaceAt: raceDays.firstRaceAt,
      timeEstimated: raceDays.timeEstimated,
      status: raceDays.status,
      dateStatus: raceDays.dateStatus,
      venueId: venues.id,
      venueSlug: venues.slug,
      venueNameEn: venues.nameEn,
      venueNameJa: venues.nameJa,
      country: venues.country,
      region: venues.region,
      timezone: venues.timezone,
      lat: venues.lat,
      lng: venues.lng,
      surface: venues.surface,
      direction: venues.direction,
      discipline: venues.discipline,
      organiser: venues.organiser,
      venueStatus: venues.status,
      circumferenceM: venues.circumferenceM,
    })
    .from(raceDays)
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(eq(raceDays.slug, slug));

  if (!dayRow) {
    return null;
  }

  const dayRaces = await db
    .select({
      id: races.id,
      slug: raceSeries.slug,
      nameEn: raceSeries.nameEn,
      nameJa: raceSeries.nameJa,
      season: races.season,
      startsAt: races.startsAt,
      dateStatus: races.dateStatus,
      grade: races.grade,
      pendingGrade: races.pendingGrade,
      surface: races.surface,
      distanceM: races.distanceM,
      obstacle: races.obstacle,
      sourceUrl: races.sourceUrl,
    })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .where(eq(races.raceDayId, dayRow.id))
    .orderBy(gradeRankSql, asc(raceSeries.slug));

  const dayStands = await db
    .select({
      standId: stands.id,
      code: stands.code,
      kind: stands.kind,
      capacity: stands.capacity,
      covered: stands.covered,
      trackView: stands.trackView,
      priceMinor: raceDayStands.priceMinor,
      currency: raceDayStands.currency,
    })
    .from(raceDayStands)
    .innerJoin(stands, eq(raceDayStands.standId, stands.id))
    .where(eq(raceDayStands.raceDayId, dayRow.id))
    .orderBy(standOrderSql);

  return {
    id: dayRow.id,
    slug: dayRow.slug,
    onDate: dayRow.onDate,
    firstRaceAt: dayRow.firstRaceAt,
    timeEstimated: dayRow.timeEstimated,
    status: dayRow.status,
    dateStatus: dayRow.dateStatus,
    venue: {
      id: dayRow.venueId,
      slug: dayRow.venueSlug,
      nameEn: dayRow.venueNameEn,
      nameJa: dayRow.venueNameJa,
      country: dayRow.country,
      region: dayRow.region,
      timezone: dayRow.timezone,
      lat: dayRow.lat,
      lng: dayRow.lng,
      surface: dayRow.surface,
      direction: dayRow.direction,
      discipline: dayRow.discipline,
      organiser: dayRow.organiser,
      status: dayRow.venueStatus,
      circumferenceM: dayRow.circumferenceM,
    },
    races: dayRaces,
    stands: dayStands,
  };
}
