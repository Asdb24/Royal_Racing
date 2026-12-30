import { and, eq, or, sql, type SQL } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { raceDays, venues } from '@/db/schema';
import { escapeLikePattern } from '@/modules/race-days';
import type { Result, Viewer } from '@/modules/identity';
import { requireActor } from '@/modules/access';
import type { AdminRaceDayListResult, AdminRaceDaySummary, Country, Currency, RaceDayStatus } from '../types';

const RACE_DAY_PAGE_SIZE = 25;

export interface AdminRaceDayFilter {
  q?: string;
  country?: Country;
  status?: RaceDayStatus;
  month?: number;
  page?: number;
}

function buildWhereClause(filter: AdminRaceDayFilter): SQL | undefined {
  const conditions: SQL[] = [];
  if (filter.country === 'US' || filter.country === 'JP') {
    conditions.push(eq(venues.country, filter.country));
  }
  if (
    filter.status === 'draft' ||
    filter.status === 'on_sale' ||
    filter.status === 'closed' ||
    filter.status === 'finished' ||
    filter.status === 'cancelled'
  ) {
    conditions.push(eq(raceDays.status, filter.status));
  }
  if (
    typeof filter.month === 'number' &&
    Number.isInteger(filter.month) &&
    filter.month >= 1 &&
    filter.month <= 12
  ) {
    conditions.push(sql`EXTRACT(MONTH FROM ${raceDays.onDate})::int = ${filter.month}`);
  }
  const q = filter.q?.trim() ?? '';
  if (q.length > 0) {
    const pattern = `%${escapeLikePattern(q)}%`;
    conditions.push(
      or(
        sql`${venues.nameEn} ILIKE ${pattern} ESCAPE '\\'`,
        sql`coalesce(${venues.nameJa}, '') ILIKE ${pattern} ESCAPE '\\'`,
        sql`${raceDays.slug} ILIKE ${pattern} ESCAPE '\\'`,
        sql`EXISTS (
          SELECT 1
          FROM races r
          JOIN race_series rs ON rs.id = r.series_id
          WHERE r.race_day_id = ${raceDays.id}
            AND (
              rs.name_en ILIKE ${pattern} ESCAPE '\\'
              OR coalesce(rs.name_ja, '') ILIKE ${pattern} ESCAPE '\\'
            )
        )`,
      )!,
    );
  }
  return conditions.length > 0 ? and(...conditions) : undefined;
}

interface RawPageRow {
  id: number;
  slug: string;
  on_date: string;
  first_race_at: Date | string;
  time_estimated: boolean;
  status: RaceDayStatus;
  date_status: 'confirmed' | 'tentative';
  venue_name_en: string;
  venue_name_ja: string | null;
  country: Country;
  timezone: string;
  currency: Currency;
  race_count: number;
  featured_race_name_en: string | null;
  featured_race_name_ja: string | null;
  priced_stand_count: number;
  total_capacity: number;
  sold_count: number;
  held_count: number;
}

function mapSummary(row: RawPageRow): AdminRaceDaySummary {
  const totalCapacity = Number(row.total_capacity);
  const soldCount = Number(row.sold_count);
  const heldCount = Number(row.held_count);
  return {
    id: Number(row.id),
    slug: row.slug,
    onDate: row.on_date,
    firstRaceAt: new Date(row.first_race_at),
    timeEstimated: row.time_estimated,
    status: row.status,
    dateStatus: row.date_status,
    venueNameEn: row.venue_name_en,
    venueNameJa: row.venue_name_ja,
    country: row.country,
    timezone: row.timezone,
    currency: row.currency,
    raceCount: Number(row.race_count),
    featuredRaceNameEn: row.featured_race_name_en,
    featuredRaceNameJa: row.featured_race_name_ja,
    pricedStandCount: Number(row.priced_stand_count),
    totalCapacity,
    soldCount,
    heldCount,
    freeCount: Math.max(0, totalCapacity - soldCount - heldCount),
  };
}

const RACE_DAY_PAGE_SQL_BODY = sql.raw(`
  race_agg AS (
    SELECT r.race_day_id, count(*)::int AS race_count,
      (ARRAY_AGG(rs.name_en ORDER BY CASE r.grade WHEN 'G1' THEN 1 WHEN 'G2' THEN 2 WHEN 'G3' THEN 3 ELSE 4 END, rs.slug, r.id))[1] AS featured_name_en,
      (ARRAY_AGG(rs.name_ja ORDER BY CASE r.grade WHEN 'G1' THEN 1 WHEN 'G2' THEN 2 WHEN 'G3' THEN 3 ELSE 4 END, rs.slug, r.id))[1] AS featured_name_ja
    FROM races r JOIN race_series rs ON rs.id = r.series_id
    WHERE r.race_day_id IN (SELECT id FROM page_days)
    GROUP BY r.race_day_id
  ),
  price_agg AS (
    SELECT rds.race_day_id, count(*)::int AS priced_stand_count
    FROM race_day_stands rds
    WHERE rds.race_day_id IN (SELECT id FROM page_days)
    GROUP BY rds.race_day_id
  ),
  cap_agg AS (
    SELECT s.venue_id, coalesce(sum(s.capacity), 0)::int AS total_capacity
    FROM stands s
    WHERE s.venue_id IN (SELECT DISTINCT venue_id FROM page_days)
    GROUP BY s.venue_id
  ),
  claim_agg AS (
    SELECT sc.race_day_id,
      count(*) FILTER (WHERE sc.state = 'sold')::int AS sold_count,
      count(*) FILTER (WHERE sc.state = 'waitlist_held' OR (sc.state = 'held' AND sc.expires_at > clock_timestamp()))::int AS held_count
    FROM seat_claims sc
    WHERE sc.race_day_id IN (SELECT id FROM page_days)
    GROUP BY sc.race_day_id
  )
  SELECT pd.id, pd.slug, pd.on_date::text AS on_date, pd.first_race_at, pd.time_estimated,
    pd.status, pd.date_status, pd.venue_name_en, pd.venue_name_ja, pd.country,
    pd.timezone, pd.currency,
    coalesce(ra.race_count, 0)::int AS race_count,
    ra.featured_name_en AS featured_race_name_en,
    ra.featured_name_ja AS featured_race_name_ja,
    coalesce(pa.priced_stand_count, 0)::int AS priced_stand_count,
    coalesce(ca_cap.total_capacity, 0)::int AS total_capacity,
    coalesce(ca.sold_count, 0)::int AS sold_count,
    coalesce(ca.held_count, 0)::int AS held_count
  FROM page_days pd
  LEFT JOIN race_agg ra ON ra.race_day_id = pd.id
  LEFT JOIN price_agg pa ON pa.race_day_id = pd.id
  LEFT JOIN cap_agg ca_cap ON ca_cap.venue_id = pd.venue_id
  LEFT JOIN claim_agg ca ON ca.race_day_id = pd.id
  ORDER BY pd.on_date ASC, pd.slug ASC, pd.id ASC
`);

async function fetchAdminRaceDayPage(
  db: Db,
  whereSql: SQL,
  offset: number,
): Promise<AdminRaceDaySummary[]> {
  const rows = await queryRows<RawPageRow>(
    db,
    sql`
      WITH page_days AS (
        SELECT
          ${raceDays.id} AS id, ${raceDays.slug} AS slug, ${raceDays.venueId} AS venue_id,
          ${raceDays.onDate} AS on_date, ${raceDays.firstRaceAt} AS first_race_at,
          ${raceDays.timeEstimated} AS time_estimated, ${raceDays.status} AS status,
          ${raceDays.dateStatus} AS date_status, ${venues.nameEn} AS venue_name_en,
          ${venues.nameJa} AS venue_name_ja, ${venues.country} AS country,
          ${venues.timezone} AS timezone, ${venues.currency} AS currency
        FROM ${raceDays}
        JOIN ${venues} ON ${venues.id} = ${raceDays.venueId}
        WHERE ${whereSql}
        ORDER BY ${raceDays.onDate} ASC, ${raceDays.slug} ASC, ${raceDays.id} ASC
        LIMIT ${RACE_DAY_PAGE_SIZE} OFFSET ${offset}
      ),
      ${RACE_DAY_PAGE_SQL_BODY}
    `,
  );
  return rows.map(mapSummary);
}

export async function listAdminRaceDays(
  db: Db,
  actor: Viewer | null,
  filter: AdminRaceDayFilter = {},
): Promise<Result<AdminRaceDayListResult, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;

  const whereClause = buildWhereClause(filter);
  const [countRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(raceDays)
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(whereClause);

  const total = Number(countRow?.total ?? 0);
  if (total === 0) {
    return { ok: true, value: { items: [], total: 0, page: 1, pages: 1 } };
  }

  const pages = Math.max(1, Math.ceil(total / RACE_DAY_PAGE_SIZE));
  const rawPage = filter.page ?? 1;
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? Math.min(rawPage, pages) : 1;
  const items = await fetchAdminRaceDayPage(
    db,
    whereClause ?? sql`true`,
    (page - 1) * RACE_DAY_PAGE_SIZE,
  );

  return { ok: true, value: { items, total, page, pages } };
}
