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
import { isRaceDayLocked } from './race-day-lock';
import { reconcileDepartedRaceDays } from './race-day-reconcile';
import { seedRaceDayStands } from './race-day-stands';
import type { MovedRaceDayRef } from './season-move-guard';
import type { RaceRow } from './rows';
import {
  aggregateRaceDays,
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
import { RACE_UPDATE_SET, toRaceValues } from './season-race-values';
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
  movedRaceDays: MovedRaceDayRef[];
  affectedDayKeys: Set<string>;
  touchedDayKeys: Set<string>;
  /** `slug|season` of the races this run removes once everything else is written. */
  retiringRaceKeys?: ReadonlySet<string>;
  nowIso?: string;
  oldTimezoneBySlug?: ReadonlyMap<string, string>;
}

interface SeasonPlanLockCtx {
  newTimezoneBySlug: ReadonlyMap<string, string>;
  oldTimezoneBySlug: ReadonlyMap<string, string>;
  nowIso?: string;
}

function isExistingDayOver(cur: ExistingRace, lockCtx: SeasonPlanLockCtx): boolean {
  const newTz = lockCtx.newTimezoneBySlug.get(cur.venueSlug);
  const oldTz = lockCtx.oldTimezoneBySlug.get(cur.venueSlug);
  const timezone = newTz ?? oldTz;
  if (timezone === undefined) return cur.raceDayStatus === 'finished' || cur.raceDayStatus === 'cancelled';
  return isRaceDayLocked({
    onDate: cur.onDate,
    status: cur.raceDayStatus,
    oldTimezone: oldTz ?? timezone,
    newTimezone: timezone,
    nowIso: lockCtx.nowIso,
  });
}

function planSingleSeasonFile(
  sf: LoadedSeasonFile,
  existing: ExistingSeasons,
  startsChangedByKey: ReadonlyMap<string, boolean>,
  missing: string[],
  canonicalSeries: ReadonlyMap<string, CanonicalSeries>,
  movedRaceDays: MovedRaceDayRef[],
  affectedDayKeys: Set<string>,
  touchedDayKeys: Set<string>,
  lockCtx: SeasonPlanLockCtx,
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

    const moved = cur.venueSlug !== r.venue_slug || cur.onDate !== r.on_date;
    const dayIsOver = isExistingDayOver(cur, lockCtx);
    const startsChanged = !moved && dayIsOver
      ? false
      : r.start_local === null
        ? cur.startsAt !== null
        : cur.startsAt === null || startsChangedByKey.get(`${r.slug}|${sf.season}`) === true;
    const raceChanged = isRaceFieldChanged(cur, r, sf.sourceGroup, startsChanged);
    const canon = canonicalSeries.get(r.slug)!;
    const seriesChangedForFile =
      sf.season === canon.season && (cur.nameEn !== canon.nameEn || cur.nameJa !== canon.nameJa);

    if (raceChanged) {
      racesToUpsert.push(entry);
      affectedDayKeys.add(dayKey);
      if (moved) {
        // Nothing was run on a cancelled day, so its races may be held again on another date.
        const wasRun = dayIsOver && cur.raceDayStatus !== 'cancelled';
        movedRaceDays.push({ raceDayId: cur.raceDayId, raceSlug: r.slug, file: sf.file, line: entry.line, dayIsOver: wasRun });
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
  nowIso?: string,
  oldTimezoneBySlug: ReadonlyMap<string, string> = venueTimezoneBySlug,
): Promise<SeasonPlan> {
  const startsChangedByKey = await checkStartsAtChanges(
    db,
    seasonFiles,
    existing,
    venueTimezoneBySlug,
    nowIso,
    oldTimezoneBySlug,
  );
  const lockCtx: SeasonPlanLockCtx = {
    newTimezoneBySlug: venueTimezoneBySlug,
    oldTimezoneBySlug,
    nowIso,
  };
  const missingByGroup = computeMissingByGroup(seasonFiles, existing);
  const reportedGroups = new Set<string>();
  const canonicalSeries = buildCanonicalSeriesMap(seasonFiles);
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
      movedRaceDays,
      affectedDayKeys,
      touchedDayKeys,
      lockCtx,
    );
  });

  const seriesToUpsert = selectSeriesToUpsert(canonicalSeries, existing.seriesBySlug);
  const oldRaceDayIdsToCheck = new Set(movedRaceDays.map((m) => m.raceDayId));
  return { filePlans, seriesToUpsert, oldRaceDayIdsToCheck, movedRaceDays, affectedDayKeys, touchedDayKeys, nowIso, oldTimezoneBySlug };
}

/** A day that also loses a race to retirement is worked out once, after that race is deleted. */
function departedDayIds(plan: SeasonPlan, existing: ExistingSeasons): Set<number> {
  const retiringDayIds = new Set(
    existing.races.filter((race) => plan.retiringRaceKeys?.has(`${race.seriesSlug}|${race.season}`)).map((race) => race.raceDayId),
  );
  return new Set([...plan.oldRaceDayIdsToCheck].filter((id) => !retiringDayIds.has(id)));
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
  oldTimezoneBySlug: ReadonlyMap<string, string> | undefined = plan.oldTimezoneBySlug,
  overwriteAdminEdits = false,
): Promise<void> {
  const dayKeysToUpsert = new Set(plan.affectedDayKeys);
  const dayKeysForStands = new Set(plan.affectedDayKeys);
  const isLockedKey = (key: string): boolean => {
    const sep = key.indexOf('|');
    const venueSlug = key.slice(0, sep);
    const venue = venueBySlug.get(venueSlug);
    if (!venue) return false;
    const dayStatus = existing.dayStatusByKey.get(key) ?? 'on_sale';
    const oldTimezone = oldTimezoneBySlug?.get(venueSlug) ?? venue.timezone;
    return isRaceDayLocked({
      onDate: key.slice(sep + 1),
      status: dayStatus,
      oldTimezone,
      newTimezone: venue.timezone,
      nowIso: plan.nowIso,
    });
  };

  for (const key of plan.touchedDayKeys) {
    if (overwriteAdminEdits && existing.dayByKey.get(key)?.editedByAdminAt && !isLockedKey(key)) dayKeysToUpsert.add(key);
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
  const stayingRaces = existingRacesForAgg.filter((race) => !plan.retiringRaceKeys?.has(`${race.seriesSlug}|${race.season}`));
  const dayAgg = aggregateRaceDays(seasonFiles, stayingRaces, venueBySlug, dayKeysToUpsert);
  const raceDayIdByKey = await upsertRaceDays(tx, dayAgg, existing.dayIdByKey, lockedPastDayKeys, overwriteAdminEdits);
  await seedRaceDayStands(tx, dayKeysForStands, venueBySlug, raceDayIdByKey, standsByVenueId);
  const seriesIdBySlug = await upsertRaceSeries(tx, plan.seriesToUpsert, existing.seriesBySlug);

  for (const fp of plan.filePlans) {
    for (const batch of chunks(fp.racesToUpsert)) {
      const vals = batch.map(({ data: r }) =>
        toRaceValues(r, fp, venueBySlug, seriesIdBySlug, raceDayIdByKey, existing.raceByKey.get(`${r.slug}|${fp.season}`), plan.nowIso, oldTimezoneBySlug),
      );
      await tx.insert(races).values(vals).onConflictDoUpdate({ target: [races.seriesId, races.season], set: RACE_UPDATE_SET });
    }
  }
  await reconcileDepartedRaceDays(tx, departedDayIds(plan, existing), {
    nowIso: plan.nowIso,
    oldTimezoneBySlug,
    overwriteAdminEdits,
  });
}
