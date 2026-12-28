import { and, asc, eq, inArray, notInArray, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { escapeLikePattern } from '@/db/like';
import { normalizeSearchText } from '@/db/text';
import { raceDays, races, stands, venues } from '@/db/schema';
import {
  loadVenueEvents,
  loadVenueUpcomingRaceDays,
  type VenueEventHorseLink,
  type VenueEventItem,
  type VenueUpcomingHeadlineRace,
  type VenueUpcomingRaceDay,
} from './venue-detail-queries';

export type {
  VenueEventHorseLink,
  VenueEventItem,
  VenueUpcomingHeadlineRace,
  VenueUpcomingRaceDay,
};

export type VenueListSort = 'upcoming' | 'name';

export type VenueDiscipline = 'gallop' | 'harness' | 'banei';

export interface VenueListItem {
  id: number;
  slug: string;
  nameEn: string;
  nameJa: string | null;
  country: 'US' | 'JP';
  region: string;
  timezone: string;
  lat: number;
  lng: number;
  surface: Array<'dirt' | 'turf' | 'synthetic'>;
  direction: 'left' | 'right' | 'straight';
  disciplines: VenueDiscipline[];
  discipline: VenueDiscipline;
  organiser: 'JRA' | 'NAR' | 'US';
  status: 'active' | 'seasonal' | 'suspended' | 'closed';
  circumferenceM: number | null;
  nextRaceDate: string | null;
  raceCount: number;
}

export interface VenueDetail {
  id: number;
  slug: string;
  nameEn: string;
  nameJa: string | null;
  country: 'US' | 'JP';
  region: string;
  timezone: string;
  lat: number;
  lng: number;
  surface: Array<'dirt' | 'turf' | 'synthetic'>;
  direction: 'left' | 'right' | 'straight';
  disciplines: VenueDiscipline[];
  discipline: VenueDiscipline;
  organiser: 'JRA' | 'NAR' | 'US';
  status: 'active' | 'seasonal' | 'suspended' | 'closed';
  circumferenceM: number | null;
  sourceUrl: string;
  stands: Array<{
    id: number;
    code: 'bend' | 'main' | 'finish' | 'standing';
    kind: 'reserved' | 'general';
    capacity: number;
    covered: boolean;
    trackView: string;
  }>;
  events: VenueEventItem[];
  upcomingRaceDays: VenueUpcomingRaceDay[];
}

const standOrderSql = sql`CASE ${stands.code} WHEN 'bend' THEN 1 WHEN 'main' THEN 2 WHEN 'finish' THEN 3 ELSE 4 END`;

const venueStatusOrderSql = sql`CASE
  WHEN ${venues.status} = 'active' AND min(${raceDays.onDate}) IS NOT NULL THEN 1
  WHEN ${venues.status} = 'active' THEN 2
  WHEN ${venues.status} = 'seasonal' THEN 3
  WHEN ${venues.status} = 'suspended' THEN 4
  ELSE 5
END`;

const activeNextDateOrderSql = sql`CASE WHEN ${venues.status} = 'active' THEN min(${raceDays.onDate}) ELSE NULL END`;

function buildVenueConditions(opts?: { country?: 'US' | 'JP'; q?: string }): SQL[] {
  const conditions: SQL[] = [];
  if (opts?.country) {
    conditions.push(eq(venues.country, opts.country));
  }
  const q = opts?.q === undefined ? '' : normalizeSearchText(opts.q);
  if (q.length > 0) {
    const pattern = `%${escapeLikePattern(q)}%`;
    conditions.push(
      or(
        sql`${venues.nameEn} ILIKE ${pattern} ESCAPE '\\'`,
        sql`coalesce(${venues.nameJa}, '') ILIKE ${pattern} ESCAPE '\\'`,
      )!,
    );
  }
  return conditions;
}

export async function listVenues(
  db: Db,
  opts?: { country?: 'US' | 'JP'; q?: string; sort?: VenueListSort; now?: Date },
): Promise<VenueListItem[]> {
  const nowIso = (opts?.now ?? new Date()).toISOString();
  const conditions = buildVenueConditions(opts);
  const orderBy =
    opts?.sort === 'name'
      ? [asc(venues.nameEn), asc(venues.slug)]
      : [
          asc(venueStatusOrderSql),
          sql`${activeNextDateOrderSql} ASC NULLS LAST`,
          asc(venues.nameEn),
          asc(venues.slug),
        ];

  return db
    .select({
      id: venues.id,
      slug: venues.slug,
      nameEn: venues.nameEn,
      nameJa: venues.nameJa,
      country: venues.country,
      region: venues.region,
      timezone: venues.timezone,
      lat: venues.lat,
      lng: venues.lng,
      surface: venues.surface,
      direction: venues.direction,
      disciplines: venues.disciplines,
      discipline: venues.discipline,
      organiser: venues.organiser,
      status: venues.status,
      circumferenceM: venues.circumferenceM,
      nextRaceDate: sql<string | null>`min(${raceDays.onDate})::text`,
      raceCount: sql<number>`count(${races.id})::int`,
    })
    .from(venues)
    .leftJoin(
      raceDays,
      and(
        eq(raceDays.venueId, venues.id),
        inArray(venues.status, ['active', 'seasonal']),
        notInArray(raceDays.status, ['draft', 'cancelled']),
        sql`${raceDays.onDate} >= (${nowIso}::timestamptz AT TIME ZONE ${venues.timezone})::date`,
      ),
    )
    .leftJoin(races, eq(races.raceDayId, raceDays.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .groupBy(venues.id)
    .orderBy(...orderBy);
}

export async function getVenue(
  db: Db,
  slug: string,
  opts?: { now?: Date },
): Promise<VenueDetail | null> {
  const [venue] = await db.select().from(venues).where(eq(venues.slug, slug));
  if (!venue) {
    return null;
  }

  const nowIso = (opts?.now ?? new Date()).toISOString();
  const [venueStands, events, upcomingRaceDays] = await Promise.all([
    db
      .select({
        id: stands.id,
        code: stands.code,
        kind: stands.kind,
        capacity: stands.capacity,
        covered: stands.covered,
        trackView: stands.trackView,
      })
      .from(stands)
      .where(eq(stands.venueId, venue.id))
      .orderBy(standOrderSql, asc(stands.id)),
    loadVenueEvents(db, venue.id),
    loadVenueUpcomingRaceDays(db, venue.id, venue.timezone, nowIso),
  ]);

  return {
    ...venue,
    stands: venueStands,
    events,
    upcomingRaceDays,
  };
}
