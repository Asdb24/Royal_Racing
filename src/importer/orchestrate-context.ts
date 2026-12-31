import type { Db } from '@/db/client';
import { throwImporterIssues } from './format-vi';
import { validateHorseJockeyRefs } from './horse-jockeys';
import { readHorses, validateHorseTitleRefs, type ExistingHorses } from './horses';
import { readJockeys, type ExistingJockeys } from './jockeys';
import { readRaceSeriesMeta, validateRaceSeriesRefs, type ExistingRaceSeriesMeta } from './race-series';
import { readSeasons, validateSeasonRefs, type ExistingSeasons } from './seasons';
import type { LoadedImportData } from './types';
import { validateVenueEventRefs } from './venue-events';
import { buildVenueRefMaps } from './venue-transitions';
import { readVenues, type ExistingVenues } from './venues';

export interface BaseContext {
  existingVenues: ExistingVenues | null;
  existingSeasons: ExistingSeasons | null;
  existingSeriesMeta: ExistingRaceSeriesMeta | null;
  existingHorses: ExistingHorses | null;
  existingJockeys: ExistingJockeys | null;
  timezoneBySlug: Map<string, string>;
}

function buildAvailableSlugSet(
  existingSlugs: Iterable<string>,
  incomingSlugs: Iterable<string> | null,
  retireMissing: boolean,
): Set<string> {
  if (retireMissing && incomingSlugs !== null) {
    return new Set(incomingSlugs);
  }
  const set = new Set(existingSlugs);
  if (incomingSlugs) {
    for (const slug of incomingSlugs) set.add(slug);
  }
  return set;
}

export async function loadAndValidateContext(
  db: Db,
  data: LoadedImportData,
  retireMissing: boolean,
  keepExisting = false,
): Promise<BaseContext> {
  const needVenues =
    data.venues !== null || data.seasonFiles.length > 0 || data.venueEventFiles.length > 0;
  const needHorses =
    data.horses !== null || data.horseTitles !== null || data.horseJockeys !== null || data.venueEventFiles.length > 0;
  const needJockeys = data.jockeys !== null || data.horseJockeys !== null;

  const existingVenues = needVenues ? await readVenues(db) : null;
  const existingSeriesMeta = data.raceSeries !== null ? await readRaceSeriesMeta(db) : null;
  const existingHorses = needHorses ? await readHorses(db) : null;
  const existingJockeys = needJockeys ? await readJockeys(db) : null;
  const { countryBySlug, timezoneBySlug, venueMetaBySlug } = buildVenueRefMaps(
    existingVenues,
    data.venues,
    retireMissing,
    keepExisting,
  );
  const incomingSeasonSeriesSlugs = data.seasonFiles.flatMap((sf) => sf.rows.map((r) => r.data.slug));
  const seriesSlugs = existingSeriesMeta
    ? buildAvailableSlugSet(
        existingSeriesMeta.bySlug.keys(),
        data.seasonFiles.length > 0 ? incomingSeasonSeriesSlugs : null,
        false,
      )
    : new Set<string>();
  const horseSlugs = buildAvailableSlugSet(
    existingHorses?.bySlug.keys() ?? [],
    data.horses ? data.horses.map((r) => r.data.slug) : null,
    retireMissing,
  );
  const jockeySlugs = buildAvailableSlugSet(
    existingJockeys?.bySlug.keys() ?? [],
    data.jockeys ? data.jockeys.map((r) => r.data.slug) : null,
    retireMissing,
  );
  const existingSeasons = data.seasonFiles.length > 0 ? await readSeasons(db) : null;
  const issues = [
    ...validateSeasonRefs(data.seasonFiles, venueMetaBySlug, keepExisting ? existingSeasons : null),
    ...(data.raceSeries && existingSeriesMeta
      ? validateRaceSeriesRefs(data.raceSeries, seriesSlugs, existingSeriesMeta, retireMissing)
      : []),
    ...(data.horseTitles ? validateHorseTitleRefs(data.horseTitles, horseSlugs) : []),
    ...(data.horseJockeys ? validateHorseJockeyRefs(data.horseJockeys, horseSlugs, jockeySlugs) : []),
    ...validateVenueEventRefs(data.venueEventFiles, countryBySlug, horseSlugs),
  ];
  if (issues.length > 0) throwImporterIssues(issues);
  return { existingVenues, existingSeasons, existingSeriesMeta, existingHorses, existingJockeys, timezoneBySlug };
}
