import { eq, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays, raceSeries, races, venues } from '@/db/schema';
import { chunks } from './batch';
import { isRaceDayLocked, type RaceDayStatus } from './race-day-lock';
import { DISCIPLINE_BY_SOURCE_GROUP, type Discipline, type RaceRow, type SourceGroup } from './rows';
import { validateSeasonRefs, type VenueRefMeta } from './season-validate';
import type { LoadedSeasonFile } from './types';

export { isRaceDayLocked, validateSeasonRefs, type RaceDayStatus, type VenueRefMeta };

export interface ExistingRace {
  id: number;
  seriesId: number;
  seriesSlug: string;
  nameEn: string;
  nameJa: string | null;
  season: number;
  raceDayId: number;
  raceDayStatus: RaceDayStatus;
  venueSlug: string;
  onDate: string;
  startsAt: Date | null;
  dateStatus: 'confirmed' | 'tentative';
  grade: 'G1' | 'G2' | 'G3' | 'L' | null;
  localGrade: string | null;
  discipline: Discipline;
  obstacle: boolean;
  distanceM: number;
  surface: 'dirt' | 'turf' | 'synthetic' | 'jump';
  pendingGrade: 'G1' | 'G2' | 'G3' | null;
  sourceGroup: SourceGroup;
  sourceUrl: string;
}

export interface ExistingSeries {
  id: number;
  slug: string;
  nameEn: string;
  nameJa: string | null;
}

export interface ExistingDayInfo {
  id: number;
  slug: string;
  venueSlug: string;
  onDate: string;
  status: RaceDayStatus;
  editedByAdminAt: Date | null;
}

export interface ExistingSeasons {
  races: ExistingRace[];
  raceByKey: Map<string, ExistingRace>;
  seriesBySlug: Map<string, ExistingSeries>;
  dayIdByKey: Map<string, number>;
  dayStatusByKey: Map<string, RaceDayStatus>;
  dayByKey: Map<string, ExistingDayInfo>;
  dayById: Map<number, ExistingDayInfo>;
}

function indexExistingSeasons(
  existingRaces: ExistingRace[],
  existingDays: Array<{
    id: number;
    slug: string;
    onDate: string;
    status: RaceDayStatus;
    editedByAdminAt: Date | null;
    venueSlug: string;
  }>,
  existingSeries: ExistingSeries[],
): ExistingSeasons {
  const raceByKey = new Map<string, ExistingRace>();
  const dayIdByKey = new Map<string, number>();
  const dayStatusByKey = new Map<string, RaceDayStatus>();
  const dayByKey = new Map<string, ExistingDayInfo>();
  const dayById = new Map<number, ExistingDayInfo>();
  for (const d of existingDays) {
    const info: ExistingDayInfo = { id: d.id, slug: d.slug, venueSlug: d.venueSlug, onDate: d.onDate, status: d.status, editedByAdminAt: d.editedByAdminAt };
    dayIdByKey.set(`${d.venueSlug}|${d.onDate}`, d.id);
    dayStatusByKey.set(`${d.venueSlug}|${d.onDate}`, d.status);
    dayByKey.set(`${d.venueSlug}|${d.onDate}`, info);
    dayById.set(d.id, info);
  }
  for (const r of existingRaces) raceByKey.set(`${r.seriesSlug}|${r.season}`, r);
  const seriesBySlug = new Map<string, ExistingSeries>();
  for (const s of existingSeries) seriesBySlug.set(s.slug, s);
  return { races: existingRaces, raceByKey, seriesBySlug, dayIdByKey, dayStatusByKey, dayByKey, dayById };
}

export async function readSeasons(db: Db): Promise<ExistingSeasons> {
  const existingRaces = await db
    .select({
      id: races.id, seriesId: races.seriesId, seriesSlug: raceSeries.slug,
      nameEn: raceSeries.nameEn, nameJa: raceSeries.nameJa, season: races.season,
      raceDayId: races.raceDayId, raceDayStatus: raceDays.status,
      venueSlug: venues.slug, onDate: raceDays.onDate, startsAt: races.startsAt,
      dateStatus: races.dateStatus, grade: races.grade, localGrade: races.localGrade,
      discipline: races.discipline, obstacle: races.obstacle, distanceM: races.distanceM,
      surface: races.surface, pendingGrade: races.pendingGrade,
      sourceGroup: races.sourceGroup, sourceUrl: races.sourceUrl,
    })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id));
  const existingDays = await db
    .select({
      id: raceDays.id, slug: raceDays.slug, onDate: raceDays.onDate,
      status: raceDays.status, editedByAdminAt: raceDays.editedByAdminAt, venueSlug: venues.slug,
    })
    .from(raceDays)
    .innerJoin(venues, eq(raceDays.venueId, venues.id));
  const existingSeries = await db.select().from(raceSeries);
  return indexExistingSeasons(existingRaces, existingDays, existingSeries);
}

export async function checkStartsAtChanges(
  db: Db,
  seasonFiles: readonly LoadedSeasonFile[],
  existing: ExistingSeasons,
  venueTimezoneBySlug: ReadonlyMap<string, string>,
  nowIso?: string,
  oldTimezoneBySlug: ReadonlyMap<string, string> = venueTimezoneBySlug,
): Promise<Map<string, boolean>> {
  const checks: Array<{ key: string; onDate: string; startLocal: string; timezone: string; curIso: string }> = [];
  const changedByKey = new Map<string, boolean>();

  for (const sf of seasonFiles) {
    for (const { data: r } of sf.rows) {
      const key = `${r.slug}|${sf.season}`;
      const cur = existing.raceByKey.get(key);
      if (!cur) continue;
      const newTimezone = venueTimezoneBySlug.get(r.venue_slug)!;
      const oldTimezone = oldTimezoneBySlug.get(cur.venueSlug) ?? newTimezone;
      if (
        cur.venueSlug === r.venue_slug &&
        cur.onDate === r.on_date &&
        isRaceDayLocked({ onDate: cur.onDate, status: cur.raceDayStatus, oldTimezone, newTimezone, nowIso })
      ) {
        changedByKey.set(key, false);
        continue;
      }
      if (r.start_local === null || cur.startsAt === null) continue;
      checks.push({ key, onDate: r.on_date, startLocal: r.start_local, timezone: newTimezone, curIso: cur.startsAt.toISOString() });
    }
  }

  for (const batch of chunks(checks)) {
    const valueTuples = batch.map(
      (c) => sql`(${c.key}::text, ${c.onDate}::text, ${c.startLocal}::text, ${c.timezone}::text, ${c.curIso}::text)`,
    );
    const res = await db.execute(sql`
      SELECT v.k,
             ((v.on_date::date + v.start_local::time) AT TIME ZONE v.tz IS DISTINCT FROM v.cur_ts::timestamptz) AS changed
      FROM (VALUES ${sql.join(valueTuples, sql`, `)}) AS v(k, on_date, start_local, tz, cur_ts)
    `);
    const rows = (res as unknown as { rows: Array<{ k: string; changed: boolean }> }).rows;
    for (const row of rows) {
      changedByKey.set(row.k, row.changed === true);
    }
  }
  return changedByKey;
}

export function isRaceFieldChanged(
  cur: ExistingRace,
  r: RaceRow,
  sourceGroup: LoadedSeasonFile['sourceGroup'],
  startsChanged: boolean,
): boolean {
  return (
    cur.venueSlug !== r.venue_slug ||
    cur.onDate !== r.on_date ||
    startsChanged ||
    cur.dateStatus !== r.date_status ||
    cur.grade !== r.grade ||
    cur.localGrade !== r.local_grade ||
    cur.discipline !== DISCIPLINE_BY_SOURCE_GROUP[sourceGroup] ||
    cur.obstacle !== r.obstacle ||
    cur.distanceM !== r.distance_m ||
    cur.surface !== r.surface ||
    cur.pendingGrade !== r.pending_grade ||
    cur.sourceGroup !== sourceGroup ||
    cur.sourceUrl !== r.source_url
  );
}

export function computeMissingByGroup(
  seasonFiles: readonly LoadedSeasonFile[],
  existing: ExistingSeasons,
): Map<string, string[]> {
  const incomingBySeason = new Map<number, Set<string>>();
  const groupKeys = new Set<string>();
  for (const sf of seasonFiles) {
    groupKeys.add(`${sf.season}:${sf.sourceGroup}`);
    const set = incomingBySeason.get(sf.season) ?? new Set<string>();
    for (const r of sf.rows) set.add(r.data.slug);
    incomingBySeason.set(sf.season, set);
  }

  const missingByGroup = new Map<string, string[]>();
  for (const groupKey of groupKeys) {
    const [seasonStr, sourceGroup] = groupKey.split(':');
    const season = Number(seasonStr);
    const incoming = incomingBySeason.get(season) ?? new Set<string>();
    const missing = existing.races
      .filter((r) => r.season === season && r.sourceGroup === sourceGroup && !incoming.has(r.seriesSlug))
      .map((r) => r.seriesSlug)
      .sort();
    missingByGroup.set(groupKey, missing);
  }
  return missingByGroup;
}
