import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceSeries, races } from '@/db/schema';
import { chunks, sqlLocalTimestamp } from './batch';
import type { ParsedCsvRow } from './csv';
import type { RaceRow } from './rows';
import {
  aggregateRaceDays,
  cleanupEmptyTentativeDays,
  seedRaceDayStands,
  upsertRaceDays,
} from './season-days';
import {
  checkStartsAtChanges,
  computeMissingByGroup,
  isRaceFieldChanged,
  readSeasons,
  validateSeasonRefs,
  type ExistingSeasons,
  type ExistingSeries,
} from './season-read';
import type { FileImportReport, LoadedSeasonFile } from './types';
import type { StandRecord, VenueRecord } from './venues';

export { readSeasons, validateSeasonRefs, type ExistingSeasons };

export interface SeasonSeriesInput {
  slug: string;
  nameEn: string;
  nameJa: string | null;
}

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
  uniqueSeries: Map<string, SeasonSeriesInput>,
  oldRaceDayIdsToCheck: Set<number>,
  affectedDayKeys: Set<string>,
  touchedDayKeys: Set<string>,
): SeasonFilePlan {
  const racesToUpsert: ParsedCsvRow<RaceRow>[] = [];
  let added = 0;
  let changed = 0;

  for (const entry of sf.rows) {
    const r = entry.data;
    const prevSeries = existing.seriesBySlug.get(r.slug);
    const seriesDiffersFromDb =
      !prevSeries || prevSeries.nameEn !== r.name_en || prevSeries.nameJa !== r.name_ja;
    if (seriesDiffersFromDb || !uniqueSeries.has(r.slug)) {
      uniqueSeries.set(r.slug, { slug: r.slug, nameEn: r.name_en, nameJa: r.name_ja });
    }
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
    const seriesChangedForFile = cur.nameEn !== r.name_en || cur.nameJa !== r.name_ja;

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
): Promise<SeasonPlan> {
  const startsChangedByKey = await checkStartsAtChanges(
    db,
    seasonFiles,
    existing,
    venueTimezoneBySlug,
  );
  const missingByGroup = computeMissingByGroup(seasonFiles, existing);
  const reportedGroups = new Set<string>();
  const uniqueSeries = new Map<string, SeasonSeriesInput>();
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
      uniqueSeries,
      oldRaceDayIdsToCheck,
      affectedDayKeys,
      touchedDayKeys,
    );
  });

  const seriesToUpsert = [...uniqueSeries.values()].filter((s) => {
    const cur = existing.seriesBySlug.get(s.slug);
    return !cur || cur.nameEn !== s.nameEn || cur.nameJa !== s.nameJa;
  });

  return { filePlans, seriesToUpsert, oldRaceDayIdsToCheck, affectedDayKeys, touchedDayKeys };
}

async function upsertRaceSeries(
  tx: Db,
  seriesToUpsert: readonly SeasonSeriesInput[],
  existingSeries: ReadonlyMap<string, ExistingSeries>,
): Promise<Map<string, number>> {
  const seriesIdBySlug = new Map<string, number>();
  for (const [slug, series] of existingSeries) {
    seriesIdBySlug.set(slug, series.id);
  }

  for (const batch of chunks(seriesToUpsert)) {
    const returned = await tx
      .insert(raceSeries)
      .values(batch)
      .onConflictDoUpdate({
        target: raceSeries.slug,
        set: { nameEn: sql`excluded.name_en`, nameJa: sql`excluded.name_ja` },
      })
      .returning({ id: raceSeries.id, slug: raceSeries.slug });
    for (const row of returned) {
      seriesIdBySlug.set(row.slug, row.id);
    }
  }

  return seriesIdBySlug;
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

  const dayAgg = aggregateRaceDays(seasonFiles, existing.races, venueBySlug, dayKeysToUpsert);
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

  await cleanupEmptyTentativeDays(tx, plan.oldRaceDayIdsToCheck);
}
