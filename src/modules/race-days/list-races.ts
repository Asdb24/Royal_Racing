import { and, asc, eq, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { normalizeSearchText } from '@/db/text';
import { raceDays, raceSeries, races, venues } from '@/db/schema';
import { escapeLikePattern, type Discipline, type RaceWhen, type SeasonFilters } from './filters';
import { gradeRankSql, type RaceListItem, type RaceListResult } from './types';

const PAGE_SIZE = 24;

function buildRaceConditions(filters: SeasonFilters, nowIso: string): SQL[] {
  const when: RaceWhen = filters.when === 'all' ? 'all' : 'upcoming';
  const dateScope =
    when === 'all'
      ? sql`${races.season} >= EXTRACT(YEAR FROM (${nowIso}::timestamptz AT TIME ZONE ${venues.timezone}))::int`
      : sql`${raceDays.onDate} >= (${nowIso}::timestamptz AT TIME ZONE ${venues.timezone})::date`;

  const conditions: SQL[] = [ne(raceDays.status, 'draft'), dateScope];

  if (filters.country) {
    conditions.push(eq(venues.country, filters.country));
  }
  const region = filters.region === undefined ? '' : normalizeSearchText(filters.region);
  if (region.length > 0) {
    conditions.push(sql`lower(${venues.region}) = lower(${region})`);
  }
  if (filters.grade === 'ungraded') {
    conditions.push(isNull(races.grade));
  } else if (filters.grade) {
    conditions.push(eq(races.grade, filters.grade));
  }
  if (filters.discipline) {
    conditions.push(eq(races.discipline, filters.discipline));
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

function normalizeDate(value: Date | string | null): Date | null {
  if (value === null) return null;
  return value instanceof Date ? value : new Date(value);
}

async function fetchClampedRacePage(db: Db, whereClause: SQL | undefined, requestedPage: number) {
  const matched = db.$with('matched').as(
    db
      .select({
        id: races.id,
        slug: sql<string>`${raceSeries.slug}`.as('race_slug'),
        nameEn: sql<string>`${raceSeries.nameEn}`.as('race_name_en'),
        nameJa: sql<string | null>`${raceSeries.nameJa}`.as('race_name_ja'),
        season: races.season,
        raceDaySlug: sql<string>`${raceDays.slug}`.as('race_day_slug'),
        venueSlug: sql<string>`${venues.slug}`.as('venue_slug'),
        venueNameEn: sql<string>`${venues.nameEn}`.as('venue_name_en'),
        venueNameJa: sql<string | null>`${venues.nameJa}`.as('venue_name_ja'),
        country: venues.country,
        region: venues.region,
        timezone: venues.timezone,
        onDate: raceDays.onDate,
        startsAt: races.startsAt,
        dateStatus: sql<'confirmed' | 'tentative'>`${races.dateStatus}`.as('race_date_status'),
        raceDayDateStatus: sql<'confirmed' | 'tentative'>`${raceDays.dateStatus}`.as('race_day_date_status'),
        status: raceDays.status,
        grade: races.grade,
        localGrade: races.localGrade,
        discipline: sql<Discipline>`${races.discipline}`.as('race_discipline'),
        pendingGrade: races.pendingGrade,
        surface: races.surface,
        distanceM: races.distanceM,
        obstacle: races.obstacle,
        totalCount: sql<number>`count(*) over()::int`.as('total_count'),
        rn: sql<number>`row_number() over(order by ${raceDays.onDate} asc, ${gradeRankSql}, ${raceSeries.slug} asc, ${races.id} asc)::int`.as('rn'),
      })
      .from(races)
      .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
      .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
      .innerJoin(venues, eq(raceDays.venueId, venues.id))
      .where(whereClause),
  );

  const safePage = Math.min(requestedPage, 2_147_483_647);
  const clampedPageSql = sql`LEAST(${safePage}::int, GREATEST(1, CEIL(${matched.totalCount}::numeric / ${PAGE_SIZE})::int))`;
  return db
    .with(matched)
    .select()
    .from(matched)
    .where(sql`${matched.rn} > (${clampedPageSql} - 1) * ${PAGE_SIZE} AND ${matched.rn} <= ${clampedPageSql} * ${PAGE_SIZE}`)
    .orderBy(asc(matched.rn));
}

function toRaceListItems(
  rows: Awaited<ReturnType<typeof fetchClampedRacePage>>,
): { items: RaceListItem[]; total: number } {
  const total = rows[0]?.totalCount ?? 0;
  const items: RaceListItem[] = rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    nameEn: row.nameEn,
    nameJa: row.nameJa,
    season: row.season,
    raceDaySlug: row.raceDaySlug,
    venueSlug: row.venueSlug,
    venueNameEn: row.venueNameEn,
    venueNameJa: row.venueNameJa,
    country: row.country,
    region: row.region,
    timezone: row.timezone,
    onDate: row.onDate,
    startsAt: normalizeDate(row.startsAt as Date | string | null),
    dateStatus: row.dateStatus,
    raceDayDateStatus: row.raceDayDateStatus,
    status: row.status,
    grade: row.grade,
    localGrade: row.localGrade,
    discipline: row.discipline,
    pendingGrade: row.pendingGrade,
    surface: row.surface,
    distanceM: row.distanceM,
    obstacle: row.obstacle,
  }));
  return { items, total };
}

export async function listRaces(
  db: Db,
  filters: SeasonFilters,
  opts?: { now?: Date },
): Promise<RaceListResult> {
  const nowIso = (opts?.now ?? new Date()).toISOString();
  const conditions = buildRaceConditions(filters, nowIso);
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const requestedPage = Number.isInteger(filters.page) && filters.page >= 1 ? filters.page : 1;

  const rows = await fetchClampedRacePage(db, whereClause, requestedPage);
  if (rows.length === 0) {
    return { items: [], total: 0, page: 1, pages: 1 };
  }

  const { items, total } = toRaceListItems(rows);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return { items, total, page: Math.min(requestedPage, pages), pages };
}
