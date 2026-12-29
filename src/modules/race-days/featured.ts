import { and, asc, eq, inArray, isNotNull, notInArray, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import {
  raceDays,
  raceDayStands,
  raceSeries,
  races,
  stands,
  venues,
} from '@/db/schema';
import { standOrderSql, type FeaturedRaceDay, type RaceDayStandPrice } from './types';

async function fetchFeaturedCandidates(db: Db, nowIso: string) {
  return db
    .select({
      raceSlug: raceSeries.slug,
      raceNameEn: raceSeries.nameEn,
      raceNameJa: raceSeries.nameJa,
      grade: races.grade,
      localGrade: races.localGrade,
      discipline: races.discipline,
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
      venueStatus: venues.status,
    })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(
      and(
        isNotNull(raceSeries.featuredRank),
        inArray(venues.status, ['active', 'seasonal']),
        notInArray(raceDays.status, ['draft', 'cancelled', 'closed', 'finished']),
        sql`${raceDays.onDate} >= (${nowIso}::timestamptz AT TIME ZONE ${venues.timezone})::date`,
        sql`EXISTS (SELECT 1 FROM ${raceDayStands} WHERE ${raceDayStands.raceDayId} = ${raceDays.id})`,
      ),
    )
    .orderBy(asc(raceSeries.featuredRank), asc(raceDays.onDate), asc(races.id));
}

async function loadStandsByDay(
  db: Db,
  dayIds: number[],
): Promise<Map<number, RaceDayStandPrice[]>> {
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
    .orderBy(standOrderSql, asc(stands.id));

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
  return standsByDay;
}

export async function listFeaturedRaceDays(
  db: Db,
  opts?: { now?: Date },
): Promise<FeaturedRaceDay[]> {
  const nowIso = (opts?.now ?? new Date()).toISOString();
  const rows = await fetchFeaturedCandidates(db, nowIso);

  const seen = new Set<string>();
  const picked: typeof rows = [];
  for (const row of rows) {
    if (seen.has(row.raceSlug)) {
      continue;
    }
    seen.add(row.raceSlug);
    picked.push(row);
  }

  if (picked.length === 0) {
    return [];
  }

  const dayIds = [...new Set(picked.map((p) => p.raceDayId))];
  const standsByDay = await loadStandsByDay(db, dayIds);

  return picked
    .map((row) => ({
      raceSlug: row.raceSlug,
      raceNameEn: row.raceNameEn,
      raceNameJa: row.raceNameJa,
      grade: row.grade,
      localGrade: row.localGrade,
      discipline: row.discipline,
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
        status: row.venueStatus,
      },
      stands: standsByDay.get(row.raceDayId) ?? [],
    }))
    .filter((day) => day.stands.length > 0);
}
