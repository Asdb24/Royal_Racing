import { and, asc, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db/client';
import {
  horseJockeys,
  horseTitles,
  horses,
  jockeys,
  raceDays,
  races,
  stands,
  venueEventHorses,
  venueEvents,
  venues,
} from '@/db/schema';

function escapeLikePattern(raw: string): string {
  return raw.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
}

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
  discipline: 'gallop' | 'harness' | 'banei';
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
  discipline: 'gallop' | 'harness' | 'banei';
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
  opts?: { country?: 'US' | 'JP' },
): Promise<VenueListItem[]> {
  const whereClause = opts?.country ? eq(venues.country, opts.country) : undefined;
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
      discipline: venues.discipline,
      organiser: venues.organiser,
      status: venues.status,
      circumferenceM: venues.circumferenceM,
      raceCount: sql<number>`count(${races.id})::int`,
    })
    .from(venues)
    .leftJoin(raceDays, eq(raceDays.venueId, venues.id))
    .leftJoin(races, eq(races.raceDayId, raceDays.id))
    .where(whereClause)
    .groupBy(venues.id)
    .orderBy(asc(venues.country), asc(venues.nameEn));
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
    .orderBy(standOrderSql);

  const rawEvents = await db
    .select()
    .from(venueEvents)
    .where(eq(venueEvents.venueId, venue.id))
    .orderBy(asc(venueEvents.year), sql`${venueEvents.onDate} ASC NULLS LAST`, asc(venueEvents.id));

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
      .orderBy(asc(horses.name));

    for (const link of links) {
      const list = horsesByEvent.get(link.eventId) ?? [];
      list.push({ slug: link.slug, name: link.name, nameJa: link.nameJa });
      horsesByEvent.set(link.eventId, list);
    }
  }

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
        sql`${raceDays.onDate} >= (${nowIso}::timestamptz AT TIME ZONE ${venue.timezone})::date`,
      ),
    )
    .orderBy(asc(raceDays.onDate))
    .limit(20);

  return {
    ...venue,
    stands: venueStands,
    events: rawEvents.map((e) => ({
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
    })),
    upcomingRaceDays,
  };
}

export async function listHorses(
  db: Db,
  opts: { country?: 'US' | 'JP'; legend?: boolean; q?: string; sort?: 'name' | 'wins' | 'year' } = {},
) {
  const conditions: SQL[] = [];
  if (opts.country) {
    conditions.push(eq(horses.country, opts.country));
  }
  if (opts.legend !== undefined) {
    conditions.push(eq(horses.legend, opts.legend));
  }
  const q = opts.q?.trim();
  if (q) {
    const pattern = `%${escapeLikePattern(q)}%`;
    conditions.push(
      or(
        sql`${horses.name} ILIKE ${pattern} ESCAPE '\\'`,
        sql`coalesce(${horses.nameJa}, '') ILIKE ${pattern} ESCAPE '\\'`,
      )!,
    );
  }

  const orderBy =
    opts.sort === 'wins'
      ? [desc(horses.wins), asc(horses.name)]
      : opts.sort === 'year'
        ? [desc(horses.foaledYear), asc(horses.name)]
        : [asc(horses.name)];

  return db
    .select()
    .from(horses)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(...orderBy);
}

export async function getHorse(db: Db, slug: string) {
  const [horse] = await db.select().from(horses).where(eq(horses.slug, slug));
  if (!horse) {
    return null;
  }

  const titles = await db
    .select({
      titleEn: horseTitles.titleEn,
      titleJa: horseTitles.titleJa,
      titleVi: horseTitles.titleVi,
      year: horseTitles.year,
    })
    .from(horseTitles)
    .where(eq(horseTitles.horseId, horse.id))
    .orderBy(asc(horseTitles.year), asc(horseTitles.titleEn));

  const linkedJockeys = await db
    .select({
      slug: jockeys.slug,
      name: jockeys.name,
      nameJa: jockeys.nameJa,
      country: jockeys.country,
    })
    .from(horseJockeys)
    .innerJoin(jockeys, eq(horseJockeys.jockeyId, jockeys.id))
    .where(eq(horseJockeys.horseId, horse.id))
    .orderBy(asc(jockeys.name));

  const events = await db
    .select({
      id: venueEvents.id,
      venueSlug: venues.slug,
      venueNameEn: venues.nameEn,
      venueNameJa: venues.nameJa,
      year: venueEvents.year,
      onDate: venueEvents.onDate,
      kind: venueEvents.kind,
      titleEn: venueEvents.titleEn,
      titleJa: venueEvents.titleJa,
      titleVi: venueEvents.titleVi,
      summaryEn: venueEvents.summaryEn,
      summaryJa: venueEvents.summaryJa,
      summaryVi: venueEvents.summaryVi,
      bodyEn: venueEvents.bodyEn,
      bodyJa: venueEvents.bodyJa,
      bodyVi: venueEvents.bodyVi,
      featured: venueEvents.featured,
      sourceUrl: venueEvents.sourceUrl,
    })
    .from(venueEventHorses)
    .innerJoin(venueEvents, eq(venueEventHorses.eventId, venueEvents.id))
    .innerJoin(venues, eq(venueEvents.venueId, venues.id))
    .where(eq(venueEventHorses.horseId, horse.id))
    .orderBy(asc(venueEvents.year), sql`${venueEvents.onDate} ASC NULLS LAST`, asc(venueEvents.id));

  return {
    ...horse,
    titles,
    jockeys: linkedJockeys,
    events,
  };
}

export async function listJockeys(
  db: Db,
  opts: { country?: 'US' | 'JP'; q?: string } = {},
) {
  const conditions: SQL[] = [];
  if (opts.country) {
    conditions.push(eq(jockeys.country, opts.country));
  }
  const q = opts.q?.trim();
  if (q) {
    const pattern = `%${escapeLikePattern(q)}%`;
    conditions.push(
      or(
        sql`${jockeys.name} ILIKE ${pattern} ESCAPE '\\'`,
        sql`coalesce(${jockeys.nameJa}, '') ILIKE ${pattern} ESCAPE '\\'`,
      )!,
    );
  }

  return db
    .select()
    .from(jockeys)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(asc(jockeys.name));
}

export async function getJockey(db: Db, slug: string) {
  const [jockey] = await db.select().from(jockeys).where(eq(jockeys.slug, slug));
  if (!jockey) {
    return null;
  }

  const linkedHorses = await db
    .select({
      slug: horses.slug,
      name: horses.name,
      nameJa: horses.nameJa,
      country: horses.country,
      foaledYear: horses.foaledYear,
      starts: horses.starts,
      wins: horses.wins,
      recordAsOf: horses.recordAsOf,
      legend: horses.legend,
      silkPattern: horses.silkPattern,
      silkColorA: horses.silkColorA,
      silkColorB: horses.silkColorB,
    })
    .from(horseJockeys)
    .innerJoin(horses, eq(horseJockeys.horseId, horses.id))
    .where(eq(horseJockeys.jockeyId, jockey.id))
    .orderBy(asc(horses.name));

  return {
    ...jockey,
    horses: linkedHorses,
  };
}
