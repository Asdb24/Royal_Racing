import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { races } from '@/db/schema';
import {
  buildCanonicalSeriesMap,
  selectSeriesToUpsert,
  upsertRaceSeries,
  type CanonicalSeries,
  type SeasonSeriesInput,
} from './season-series';
import { chunks, sqlLocalTimestamp } from './batch';
import type { ParsedCsvRow } from './csv';
import { reconcileDepartedRaceDays } from './race-day-reconcile';
import { DISCIPLINE_BY_SOURCE_GROUP, type RaceRow } from './rows';
import {
  aggregateRaceDays,
  seedRaceDayStands,
  upsertRaceDays,
} from './season-days';
import {
  checkStartsAtChanges,
  computeMissingByGroup,
  isRaceFieldChanged,
  readSeasons,
  validateSeasonRefs,
  type ExistingRace,
  type ExistingSeasons,
  type VenueRefMeta,
} from './season-read';
import type { FileImportReport, LoadedSeasonFile } from './types';
import type { StandRecord, VenueRecord } from './venues';

export { readSeasons, validateSeasonRefs, type ExistingSeasons, type VenueRefMeta, type SeasonSeriesInput };

export interface SeasonFilePlan {
  file: string;
  season: number;
  sourceGroup: LoadedSeasonFile['sourceGroup'];
  report: FileImportReport;
  racesToUpsert: ParsedCsvRow<RaceRow>[];
}

export interface SeasonPlan {
  filePlans: SeasonFilePlan[];
  seriesToUpsert: SeasonSeriesInput[];
  oldRaceDayIdsToCheck: Set<number>;
  affectedDayKeys: Set<string>;
  touchedDayKeys: Set<string>;
}

const RACE_UPDATE_SET = {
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

function planSingleSeasonFile(
  sf: LoadedSeasonFile,
  existing: ExistingSeasons,
  startsChangedByKey: ReadonlyMap<string, boolean>,
  missing: string[],
  canonicalSeries: ReadonlyMap<string, CanonicalSeries>,
  oldRaceDayIdsToCheck: Set<number>,
  affectedDayKeys: Set<string>,
  touchedDayKeys: Set<string>,
): SeasonFilePlan {
  const racesToUpsert: ParsedCsvRow<RaceRow>[] = [];
  let added = 0;
  let changed = 0;

  for (const entry of sf.rows) {
    const r = entry.data;
    const dayKey = `${r.venue_slug}|${r.on_date}`;
    touchedDayKeys.add(dayKey);
    if (!existing.dayIdByKey.has(dayKey)) {
      affectedDayKeys.add(dayKey);
    }

    const cur = existing.raceByKey.get(`${r.slug}|${sf.season}`);
    if (!cur) {
      added++;
      racesToUpsert.push(entry);
      affectedDayKeys.add(dayKey);
      continue;
    }

    const startsChanged =
      r.start_local === null
        ? cur.startsAt !== null
        : cur.startsAt === null || startsChangedByKey.get(`${r.slug}|${sf.season}`) === true;
    const raceChanged = isRaceFieldChanged(cur, r, sf.sourceGroup, startsChanged);
    const canon = canonicalSeries.get(r.slug)!;
    const seriesChangedForFile =
      sf.season === canon.season && (cur.nameEn !== canon.nameEn || cur.nameJa !== canon.nameJa);

    if (raceChanged) {
      racesToUpsert.push(entry);
      affectedDayKeys.add(dayKey);
      if (cur.venueSlug !== r.venue_slug || cur.onDate !== r.on_date) {
        oldRaceDayIdsToCheck.add(cur.raceDayId);
      }
    }
    if (raceChanged || seriesChangedForFile) {
      changed++;
    }
  }

  return {
    file: sf.file,
    season: sf.season,
    sourceGroup: sf.sourceGroup,
    report: { file: sf.file, added, changed, missing },
    racesToUpsert,
  };
}

export async function planSeasons(
  db: Db,
  existing: ExistingSeasons,
  seasonFiles: readonly LoadedSeasonFile[],
  venueTimezoneBySlug: ReadonlyMap<string, string>,
  changedTimezones?: ReadonlyMap<string, { oldTimezone: string; newTimezone: string }>,
  nowIso?: string,
): Promise<SeasonPlan> {
  const startsChangedByKey = await checkStartsAtChanges(
    db,
    seasonFiles,
    existing,
    venueTimezoneBySlug,
    changedTimezones,
    nowIso,
  );
  const missingByGroup = computeMissingByGroup(seasonFiles, existing);
  const reportedGroups = new Set<string>();
  const canonicalSeries = buildCanonicalSeriesMap(seasonFiles);
  const oldRaceDayIdsToCheck = new Set<number>();
  const affectedDayKeys = new Set<string>();
  const touchedDayKeys = new Set<string>();

  const filePlans = seasonFiles.map((sf) => {
    const groupKey = `${sf.season}:${sf.sourceGroup}`;
    const missing = reportedGroups.has(groupKey) ? [] : (missingByGroup.get(groupKey) ?? []);
    reportedGroups.add(groupKey);
    return planSingleSeasonFile(
      sf,
      existing,
      startsChangedByKey,
      missing,
      canonicalSeries,
      oldRaceDayIdsToCheck,
      affectedDayKeys,
      touchedDayKeys,
    );
  });

  const seriesToUpsert = selectSeriesToUpsert(canonicalSeries, existing.seriesBySlug);

  return { filePlans, seriesToUpsert, oldRaceDayIdsToCheck, affectedDayKeys, touchedDayKeys };
}

function toRaceValues(
  r: RaceRow,
  fp: SeasonFilePlan,
  venueBySlug: ReadonlyMap<string, VenueRecord>,
  seriesIdBySlug: ReadonlyMap<string, number>,
  raceDayIdByKey: ReadonlyMap<string, number>,
) {
  const v = venueBySlug.get(r.venue_slug)!;
  return {
    seriesId: seriesIdBySlug.get(r.slug)!,
    raceDayId: raceDayIdByKey.get(`${r.venue_slug}|${r.on_date}`)!,
    season: fp.season,
    startsAt: r.start_local === null ? null : sqlLocalTimestamp(r.on_date, r.start_local, v.timezone),
    dateStatus: r.date_status,
    grade: r.grade,
    localGrade: r.local_grade,
    discipline: DISCIPLINE_BY_SOURCE_GROUP[fp.sourceGroup],
    obstacle: r.obstacle,
    distanceM: r.distance_m,
    surface: r.surface,
    pendingGrade: r.pending_grade,
    sourceGroup: fp.sourceGroup,
    sourceUrl: r.source_url,
  };
}

export async function writeSeasons(
  tx: Db,
  plan: SeasonPlan,
  seasonFiles: readonly LoadedSeasonFile[],
  existing: ExistingSeasons,
  venueBySlug: ReadonlyMap<string, VenueRecord>,
  standsByVenueId: ReadonlyMap<number, readonly StandRecord[]>,
  venuesWithNewStands: ReadonlySet<number>,
  changedTimezoneVenueSlugs: ReadonlySet<string>,
): Promise<void> {
  const dayKeysToUpsert = new Set(plan.affectedDayKeys);
  const dayKeysForStands = new Set(plan.affectedDayKeys);

  for (const key of plan.touchedDayKeys) {
    const venueSlug = key.slice(0, key.indexOf('|'));
    if (changedTimezoneVenueSlugs.has(venueSlug)) {
      dayKeysToUpsert.add(key);
      dayKeysForStands.add(key);
    }
    const venue = venueBySlug.get(venueSlug);
    if (venue && venuesWithNewStands.has(venue.id)) {
      dayKeysForStands.add(key);
    }
  }

  let existingRacesForAgg: readonly ExistingRace[] = existing.races;
  if (changedTimezoneVenueSlugs.size > 0) {
    existingRacesForAgg = (await readSeasons(tx)).races;
  }

  const dayAgg = aggregateRaceDays(seasonFiles, existingRacesForAgg, venueBySlug, dayKeysToUpsert);
  const raceDayIdByKey = await upsertRaceDays(tx, dayAgg, existing.dayIdByKey);
  await seedRaceDayStands(tx, dayKeysForStands, venueBySlug, raceDayIdByKey, standsByVenueId);
  const seriesIdBySlug = await upsertRaceSeries(tx, plan.seriesToUpsert, existing.seriesBySlug);

  for (const fp of plan.filePlans) {
    for (const batch of chunks(fp.racesToUpsert)) {
      await tx
        .insert(races)
        .values(batch.map(({ data: r }) => toRaceValues(r, fp, venueBySlug, seriesIdBySlug, raceDayIdByKey)))
        .onConflictDoUpdate({
          target: [races.seriesId, races.season],
          set: RACE_UPDATE_SET,
        });
    }
  }

  await reconcileDepartedRaceDays(tx, plan.oldRaceDayIdsToCheck);
}
