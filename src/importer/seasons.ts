import type { Db } from '@/db/client';
import { races } from '@/db/schema';
import {
  buildCanonicalSeriesMap,
  selectSeriesToUpsert,
  upsertRaceSeries,
  type CanonicalSeries,
  type SeasonSeriesInput,
} from './season-series';
import { chunks } from './batch';
import type { ParsedCsvRow } from './csv';
import { reconcileDepartedRaceDays } from './race-day-reconcile';
import { seedRaceDayStands } from './race-day-stands';
import type { RaceRow } from './rows';
import {
  aggregateRaceDays,
  upsertRaceDays,
} from './season-days';
import {
  checkStartsAtChanges,
  computeMissingByGroup,
  isLockedPastDay,
  isRaceFieldChanged,
  readSeasons,
  validateSeasonRefs,
  type ExistingSeasons,
  type VenueRefMeta,
} from './season-read';
import { RACE_UPDATE_SET, toRaceValues } from './season-race-values';
import type { FileImportReport, LoadedSeasonFile } from './types';
import type { MovedRaceDayRef } from './season-move-guard';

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
  movedRaceDays: MovedRaceDayRef[];
  affectedDayKeys: Set<string>;
  touchedDayKeys: Set<string>;
  nowIso?: string;
}

function recordMovedRaceDay(
  cur: ExistingSeasons['races'][number],
  r: RaceRow,
  sf: LoadedSeasonFile,
  line: number,
  oldRaceDayIdsToCheck: Set<number>,
  movedRaceDays: MovedRaceDayRef[],
): void {
  if (cur.venueSlug === r.venue_slug && cur.onDate === r.on_date) return;
  oldRaceDayIdsToCheck.add(cur.raceDayId);
  movedRaceDays.push({
    raceDayId: cur.raceDayId,
    venueSlug: cur.venueSlug,
    onDate: cur.onDate,
    raceSlug: r.slug,
    file: sf.file,
    line,
  });
}

function planSingleSeasonFile(
  sf: LoadedSeasonFile,
  existing: ExistingSeasons,
  startsChangedByKey: ReadonlyMap<string, boolean>,
  missing: string[],
  canonicalSeries: ReadonlyMap<string, CanonicalSeries>,
  oldRaceDayIdsToCheck: Set<number>,
  movedRaceDays: MovedRaceDayRef[],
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
    if (!existing.dayIdByKey.has(dayKey)) affectedDayKeys.add(dayKey);

    const cur = existing.raceByKey.get(`${r.slug}|${sf.season}`);
    if (!cur) {
      added++;
      racesToUpsert.push(entry);
      affectedDayKeys.add(dayKey);
      continue;
    }

    const startsChanged = r.start_local === null
      ? cur.startsAt !== null
      : cur.startsAt === null || startsChangedByKey.get(`${r.slug}|${sf.season}`) === true;
    const raceChanged = isRaceFieldChanged(cur, r, sf.sourceGroup, startsChanged);
    const canon = canonicalSeries.get(r.slug)!;
    const seriesChangedForFile = sf.season === canon.season && (cur.nameEn !== canon.nameEn || cur.nameJa !== canon.nameJa);

    if (raceChanged) {
      racesToUpsert.push(entry);
      affectedDayKeys.add(dayKey);
      recordMovedRaceDay(cur, r, sf, entry.line, oldRaceDayIdsToCheck, movedRaceDays);
    }
    if (raceChanged || seriesChangedForFile) changed++;
  }

  return { file: sf.file, season: sf.season, sourceGroup: sf.sourceGroup, report: { file: sf.file, added, changed, missing }, racesToUpsert };
}

export async function planSeasons(
  db: Db,
  existing: ExistingSeasons,
  seasonFiles: readonly LoadedSeasonFile[],
  venueTimezoneBySlug: ReadonlyMap<string, string>,
  nowIso?: string,
): Promise<SeasonPlan> {
  const startsChangedByKey = await checkStartsAtChanges(
    db,
    seasonFiles,
    existing,
    venueTimezoneBySlug,
    nowIso,
  );
  const missingByGroup = computeMissingByGroup(seasonFiles, existing);
  const reportedGroups = new Set<string>();
  const canonicalSeries = buildCanonicalSeriesMap(seasonFiles);
  const oldRaceDayIdsToCheck = new Set<number>();
  const movedRaceDays: MovedRaceDayRef[] = [];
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
      movedRaceDays,
      affectedDayKeys,
      touchedDayKeys,
    );
  });

  const seriesToUpsert = selectSeriesToUpsert(canonicalSeries, existing.seriesBySlug);
  return { filePlans, seriesToUpsert, oldRaceDayIdsToCheck, movedRaceDays, affectedDayKeys, touchedDayKeys, nowIso };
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
  const isLockedKey = (key: string): boolean => {
    const sep = key.indexOf('|');
    const venue = venueBySlug.get(key.slice(0, sep));
    const dayStatus = existing.dayStatusByKey.get(key);
    return venue !== undefined && dayStatus !== undefined && isLockedPastDay(key.slice(sep + 1), dayStatus, venue.timezone, plan.nowIso);
  };

  for (const key of plan.touchedDayKeys) {
    const venueSlug = key.slice(0, key.indexOf('|'));
    if (changedTimezoneVenueSlugs.has(venueSlug) && !isLockedKey(key)) {
      dayKeysToUpsert.add(key);
      dayKeysForStands.add(key);
    }
    const venue = venueBySlug.get(venueSlug);
    if (venue && venuesWithNewStands.has(venue.id)) dayKeysForStands.add(key);
  }

  const lockedPastDayKeys = new Set([...dayKeysToUpsert].filter(isLockedKey));
  const existingRacesForAgg = changedTimezoneVenueSlugs.size > 0 ? (await readSeasons(tx)).races : existing.races;
  const dayAgg = aggregateRaceDays(seasonFiles, existingRacesForAgg, venueBySlug, dayKeysToUpsert);
  const raceDayIdByKey = await upsertRaceDays(tx, dayAgg, existing.dayIdByKey, lockedPastDayKeys);
  await seedRaceDayStands(tx, dayKeysForStands, venueBySlug, raceDayIdByKey, standsByVenueId);
  const seriesIdBySlug = await upsertRaceSeries(tx, plan.seriesToUpsert, existing.seriesBySlug);

  for (const fp of plan.filePlans) {
    for (const batch of chunks(fp.racesToUpsert)) {
      const vals = batch.map(({ data: r }) =>
        toRaceValues(r, fp, venueBySlug, seriesIdBySlug, raceDayIdByKey, existing.raceByKey.get(`${r.slug}|${fp.season}`), plan.nowIso),
      );
      await tx.insert(races).values(vals).onConflictDoUpdate({ target: [races.seriesId, races.season], set: RACE_UPDATE_SET });
    }
  }
  await reconcileDepartedRaceDays(tx, plan.oldRaceDayIdsToCheck);
}
