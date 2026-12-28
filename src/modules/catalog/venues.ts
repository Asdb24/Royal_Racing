import { and, asc, eq, inArray, ne, notInArray, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { escapeLikePattern } from '@/db/like';
import { normalizeSearchText } from '@/db/text';
import {
  horses,
  raceDays,
  races,
  stands,
  venueEventHorses,
  venueEvents,
  venues,
} from '@/db/schema';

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
  raceCount: number;
}

export interface VenueEventHorseLink {
  slug: string;
  name: string;
  nameJa: string | null;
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
  upcomingRaceDays: Array<{
    slug: string;
    onDate: string;
    dateStatus: 'confirmed' | 'tentative';
    status: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
  }>;
}

const standOrderSql = sql`CASE ${stands.code} WHEN 'bend' THEN 1 WHEN 'main' THEN 2 WHEN 'finish' THEN 3 ELSE 4 END`;

export async function listVenues(
  db: Db,
  opts?: { country?: 'US' | 'JP'; q?: string; now?: Date },
): Promise<VenueListItem[]> {
  const nowIso = (opts?.now ?? new Date()).toISOString();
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
      raceCount: sql<number>`count(${races.id})::int`,
    })
    .from(venues)
    .leftJoin(
      raceDays,
      and(
        eq(raceDays.venueId, venues.id),
        notInArray(raceDays.status, ['draft', 'cancelled']),
        sql`${raceDays.onDate} >= (${nowIso}::timestamptz AT TIME ZONE ${venues.timezone})::date`,
      ),
    )
    .leftJoin(races, eq(races.raceDayId, raceDays.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .groupBy(venues.id)
    .orderBy(asc(venues.country), asc(venues.nameEn), asc(venues.slug));
}

async function loadVenueEvents(db: Db, venueId: number): Promise<VenueEventItem[]> {
  const rawEvents = await db
    .select()
    .from(venueEvents)
    .where(eq(venueEvents.venueId, venueId))
    .orderBy(
      asc(venueEvents.year),
      sql`${venueEvents.onDate} ASC NULLS LAST`,
      asc(venueEvents.id),
    );

  const horsesByEvent = new Map<number, VenueEventHorseLink[]>();
  if (rawEvents.length > 0) {
    const links = await db
      .select({
        eventId: venueEventHorses.eventId,
        slug: horses.slug,
        name: horses.name,
        nameJa: horses.nameJa,
      })
      .from(venueEventHorses)
      .innerJoin(horses, eq(venueEventHorses.horseId, horses.id))
      .where(
        inArray(
          venueEventHorses.eventId,
          rawEvents.map((e) => e.id),
        ),
      )
      .orderBy(asc(horses.name), asc(horses.slug));

    for (const link of links) {
      const list = horsesByEvent.get(link.eventId) ?? [];
      list.push({ slug: link.slug, name: link.name, nameJa: link.nameJa });
      horsesByEvent.set(link.eventId, list);
    }
  }

  return rawEvents.map((e) => ({
    id: e.id,
    year: e.year,
    onDate: e.onDate,
    kind: e.kind,
    titleEn: e.titleEn,
    titleJa: e.titleJa,
    titleVi: e.titleVi,
    summaryEn: e.summaryEn,
    summaryJa: e.summaryJa,
    summaryVi: e.summaryVi,
    bodyEn: e.bodyEn,
    bodyJa: e.bodyJa,
    bodyVi: e.bodyVi,
    featured: e.featured,
    sourceUrl: e.sourceUrl,
    horses: horsesByEvent.get(e.id) ?? [],
  }));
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

  const venueStands = await db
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
    .orderBy(standOrderSql, asc(stands.id));

  const events = await loadVenueEvents(db, venue.id);

  const nowIso = (opts?.now ?? new Date()).toISOString();
  const upcomingRaceDays = await db
    .select({
      slug: raceDays.slug,
      onDate: raceDays.onDate,
      dateStatus: raceDays.dateStatus,
      status: raceDays.status,
    })
    .from(raceDays)
    .where(
      and(
        eq(raceDays.venueId, venue.id),
        ne(raceDays.status, 'draft'),
        sql`${raceDays.onDate} >= (${nowIso}::timestamptz AT TIME ZONE ${venue.timezone})::date`,
      ),
    )
    .orderBy(asc(raceDays.onDate), asc(raceDays.slug))
    .limit(20);

  return {
    ...venue,
    stands: venueStands,
    events,
    upcomingRaceDays,
  };
}
