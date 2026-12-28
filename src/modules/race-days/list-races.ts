import { and, asc, eq, ne, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { normalizeSearchText } from '@/db/text';
import { raceDays, raceSeries, races, venues } from '@/db/schema';
import { escapeLikePattern, type SeasonFilters } from './filters';
import { gradeRankSql, type RaceListResult } from './types';

const PAGE_SIZE = 24;

function buildRaceConditions(filters: SeasonFilters, nowIso: string): SQL[] {
  const conditions: SQL[] = [
    ne(raceDays.status, 'draft'),
    sql`${raceDays.onDate} >= (${nowIso}::timestamptz AT TIME ZONE ${venues.timezone})::date`,
  ];

  if (filters.country) {
    conditions.push(eq(venues.country, filters.country));
  }
  const region = filters.region === undefined ? '' : normalizeSearchText(filters.region);
  if (region.length > 0) {
    conditions.push(sql`lower(${venues.region}) = lower(${region})`);
  }
  if (filters.grade) {
    conditions.push(eq(races.grade, filters.grade));
  }
  if (filters.surface) {
    conditions.push(eq(races.surface, filters.surface));
  }
  if (filters.month !== undefined) {
    conditions.push(sql`EXTRACT(MONTH FROM ${raceDays.onDate})::int = ${filters.month}`);
  }
  const q = filters.q === undefined ? '' : normalizeSearchText(filters.q);
  if (q.length > 0) {
    const pattern = `%${escapeLikePattern(q)}%`;
    conditions.push(
      or(
        sql`${raceSeries.nameEn} ILIKE ${pattern} ESCAPE '\\'`,
        sql`coalesce(${raceSeries.nameJa}, '') ILIKE ${pattern} ESCAPE '\\'`,
      )!,
    );
  }

  return conditions;
}

async function fetchRacePage(db: Db, whereClause: SQL | undefined, offset: number) {
  return db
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
      status: raceDays.status,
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
    .orderBy(asc(raceDays.onDate), gradeRankSql, asc(raceSeries.slug), asc(races.id))
    .limit(PAGE_SIZE)
    .offset(offset);
}

export async function listRaces(
  db: Db,
  filters: SeasonFilters,
  opts?: { now?: Date },
): Promise<RaceListResult> {
  const nowIso = (opts?.now ?? new Date()).toISOString();
  const conditions = buildRaceConditions(filters, nowIso);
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
  const items = await fetchRacePage(db, whereClause, (page - 1) * PAGE_SIZE);

  return { items, total, page, pages };
}
