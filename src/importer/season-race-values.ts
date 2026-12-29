import { sql } from 'drizzle-orm';
import { sqlLocalTimestamp } from './batch';
import { isRaceDayLocked } from './race-day-lock';
import { DISCIPLINE_BY_SOURCE_GROUP, type RaceRow } from './rows';
import type { ExistingRace } from './season-read';
import type { LoadedSeasonFile } from './types';
import type { VenueRecord } from './venues';

export const RACE_UPDATE_SET = {
  raceDayId: sql`excluded.race_day_id`,
  startsAt: sql`excluded.starts_at`,
  dateStatus: sql`excluded.date_status`,
  grade: sql`excluded.grade`,
  localGrade: sql`excluded.local_grade`,
  discipline: sql`excluded.discipline`,
  obstacle: sql`excluded.obstacle`,
  distanceM: sql`excluded.distance_m`,
  surface: sql`excluded.surface`,
  pendingGrade: sql`excluded.pending_grade`,
  sourceGroup: sql`excluded.source_group`,
  sourceUrl: sql`excluded.source_url`,
};

function isExistingRaceLocked(
  cur: ExistingRace | undefined,
  r: RaceRow,
  oldTimezone: string,
  newTimezone: string,
  nowIso: string | undefined,
): cur is ExistingRace {
  return (
    cur !== undefined &&
    cur.venueSlug === r.venue_slug &&
    cur.onDate === r.on_date &&
    isRaceDayLocked({
      onDate: cur.onDate,
      status: cur.raceDayStatus,
      oldTimezone,
      newTimezone,
      nowIso,
    })
  );
}

export function toRaceValues(
  r: RaceRow,
  file: Pick<LoadedSeasonFile, 'season' | 'sourceGroup'>,
  venueBySlug: ReadonlyMap<string, VenueRecord>,
  seriesIdBySlug: ReadonlyMap<string, number>,
  raceDayIdByKey: ReadonlyMap<string, number>,
  existingRace: ExistingRace | undefined,
  nowIso: string | undefined,
  oldTimezoneBySlug?: ReadonlyMap<string, string>,
) {
  const v = venueBySlug.get(r.venue_slug)!;
  const oldTimezone = existingRace
    ? (oldTimezoneBySlug?.get(existingRace.venueSlug) ?? v.timezone)
    : v.timezone;
  const startsAt = isExistingRaceLocked(existingRace, r, oldTimezone, v.timezone, nowIso)
    ? existingRace.startsAt === null
      ? null
      : sql`${existingRace.startsAt.toISOString()}::timestamptz`
    : r.start_local === null
      ? null
      : sqlLocalTimestamp(r.on_date, r.start_local, v.timezone);
  return {
    seriesId: seriesIdBySlug.get(r.slug)!,
    raceDayId: raceDayIdByKey.get(`${r.venue_slug}|${r.on_date}`)!,
    season: file.season,
    startsAt,
    dateStatus: r.date_status,
    grade: r.grade,
    localGrade: r.local_grade,
    discipline: DISCIPLINE_BY_SOURCE_GROUP[file.sourceGroup],
    obstacle: r.obstacle,
    distanceM: r.distance_m,
    surface: r.surface,
    pendingGrade: r.pending_grade,
    sourceGroup: file.sourceGroup,
    sourceUrl: r.source_url,
  };
}
