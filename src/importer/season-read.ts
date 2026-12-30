import { eq, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays, raceSeries, races, venues } from '@/db/schema';
import { chunks } from './batch';
import type { ImporterIssue } from './errors';
import { isRaceDayLocked, type RaceDayStatus } from './race-day-lock';
import { DISCIPLINE_BY_SOURCE_GROUP, type Discipline, type RaceRow, type SourceGroup } from './rows';
import type { LoadedSeasonFile } from './types';

export { isRaceDayLocked, type RaceDayStatus };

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

export interface ExistingSeasons {
  races: ExistingRace[];
  raceByKey: Map<string, ExistingRace>;
  seriesBySlug: Map<string, ExistingSeries>;
  dayIdByKey: Map<string, number>;
  dayStatusByKey: Map<string, RaceDayStatus>;
}

export async function readSeasons(db: Db): Promise<ExistingSeasons> {
  const existingRaces = await db
    .select({
      id: races.id,
      seriesId: races.seriesId,
      seriesSlug: raceSeries.slug,
      nameEn: raceSeries.nameEn,
      nameJa: raceSeries.nameJa,
      season: races.season,
      raceDayId: races.raceDayId,
      raceDayStatus: raceDays.status,
      venueSlug: venues.slug,
      onDate: raceDays.onDate,
      startsAt: races.startsAt,
      dateStatus: races.dateStatus,
      grade: races.grade,
      localGrade: races.localGrade,
      discipline: races.discipline,
      obstacle: races.obstacle,
      distanceM: races.distanceM,
      surface: races.surface,
      pendingGrade: races.pendingGrade,
      sourceGroup: races.sourceGroup,
      sourceUrl: races.sourceUrl,
    })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id));

  const existingDays = await db
    .select({ id: raceDays.id, onDate: raceDays.onDate, status: raceDays.status, venueSlug: venues.slug })
    .from(raceDays)
    .innerJoin(venues, eq(raceDays.venueId, venues.id));
  const existingSeries = await db.select().from(raceSeries);
  const raceByKey = new Map<string, ExistingRace>();
  const dayIdByKey = new Map<string, number>();
  const dayStatusByKey = new Map<string, RaceDayStatus>();
  for (const d of existingDays) {
    dayIdByKey.set(`${d.venueSlug}|${d.onDate}`, d.id);
    dayStatusByKey.set(`${d.venueSlug}|${d.onDate}`, d.status);
  }
  for (const r of existingRaces) {
    raceByKey.set(`${r.seriesSlug}|${r.season}`, r);
  }

  const seriesBySlug = new Map<string, ExistingSeries>();
  for (const s of existingSeries) {
    seriesBySlug.set(s.slug, s);
  }

  return { races: existingRaces, raceByKey, seriesBySlug, dayIdByKey, dayStatusByKey };
}

export interface VenueRefMeta {
  status: 'active' | 'seasonal' | 'suspended' | 'closed';
  disciplines: readonly Discipline[];
}

export function validateSeasonRefs(
  seasonFiles: readonly LoadedSeasonFile[],
  venueMetaBySlug: ReadonlyMap<string, VenueRefMeta>,
  existingSeasons?: ExistingSeasons | null,
): ImporterIssue[] {
  const issues: ImporterIssue[] = [];
  const seenBySeason = new Map<string, { file: string; line: number }>();
  for (const sf of seasonFiles) {
    const expected = DISCIPLINE_BY_SOURCE_GROUP[sf.sourceGroup];
    for (const row of sf.rows) {
      const slugKey = `${sf.season}|${row.data.slug}`;
      const prev = seenBySeason.get(slugKey);
      if (prev !== undefined) {
        issues.push({
          code: 'DUPLICATE_KEY', file: sf.file, line: row.line, key: row.data.slug,
          firstLine: prev.line, firstFile: prev.file,
        });
      } else {
        seenBySeason.set(slugKey, { file: sf.file, line: row.line });
      }
      const curRace = existingSeasons?.raceByKey.get(`${row.data.slug}|${sf.season}`);
      const unchangedAtVenue = curRace !== undefined && curRace.venueSlug === row.data.venue_slug && curRace.onDate === row.data.on_date;
      const unchangedDiscipline = curRace !== undefined && curRace.venueSlug === row.data.venue_slug && curRace.discipline === expected;
      const meta = venueMetaBySlug.get(row.data.venue_slug);
      if (!meta) {
        issues.push({ code: 'VENUE_NOT_FOUND', file: sf.file, line: row.line, venueSlug: row.data.venue_slug });
      } else if (!unchangedAtVenue && (meta.status === 'closed' || meta.status === 'suspended')) {
        issues.push({ code: 'VENUE_INACTIVE', file: sf.file, line: row.line, venueSlug: row.data.venue_slug, status: meta.status });
      } else if (!unchangedDiscipline && !meta.disciplines.includes(expected)) {
        issues.push({
          code: 'VENUE_DISCIPLINE_MISMATCH', file: sf.file, line: row.line,
          venueSlug: row.data.venue_slug, actual: meta.disciplines.join(';'), expected,
        });
      }
    }
  }
  return issues;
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
