import { and, asc, eq, ne } from 'drizzle-orm';
import type { Db } from '@/db/client';
import {
  raceDays,
  raceDayStands,
  raceSeries,
  races,
  stands,
  venues,
} from '@/db/schema';
import { gradeRankSql, standOrderSql, type RaceDayDetail } from './types';

async function fetchRaceDayHeader(db: Db, slug: string) {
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
    .where(and(eq(raceDays.slug, slug), ne(raceDays.status, 'draft')));
  return dayRow ?? null;
}

async function fetchRaceDayRaces(db: Db, raceDayId: number) {
  return db
    .select({
      id: races.id,
      seriesId: races.seriesId,
      slug: raceSeries.slug,
      nameEn: raceSeries.nameEn,
      nameJa: raceSeries.nameJa,
      season: races.season,
      startsAt: races.startsAt,
      dateStatus: races.dateStatus,
      grade: races.grade,
      localGrade: races.localGrade,
      discipline: races.discipline,
      pendingGrade: races.pendingGrade,
      surface: races.surface,
      distanceM: races.distanceM,
      obstacle: races.obstacle,
      sourceUrl: races.sourceUrl,
    })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .where(eq(races.raceDayId, raceDayId))
    .orderBy(gradeRankSql, asc(raceSeries.slug), asc(races.id));
}

async function fetchRaceDayStands(db: Db, raceDayId: number) {
  return db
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
    .where(eq(raceDayStands.raceDayId, raceDayId))
    .orderBy(standOrderSql, asc(stands.id));
}

export async function getRaceDay(db: Db, slug: string): Promise<RaceDayDetail | null> {
  const dayRow = await fetchRaceDayHeader(db, slug);
  if (!dayRow) {
    return null;
  }

  const dayRaces = await fetchRaceDayRaces(db, dayRow.id);
  const dayStands = await fetchRaceDayStands(db, dayRow.id);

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
