import type { Db } from '@/db/client';
import { validateHorseJockeyRefs } from './horse-jockeys';
import { readHorses, validateHorseTitleRefs, type ExistingHorses } from './horses';
import { readJockeys, type ExistingJockeys } from './jockeys';
import { readRaceSeriesMeta, validateRaceSeriesRefs, type ExistingRaceSeriesMeta } from './race-series';
import { validateSeasonRefs, type VenueRefMeta } from './seasons';
import type { LoadedImportData } from './types';
import { validateVenueEventRefs } from './venue-events';
import { readVenues, type ExistingVenues } from './venues';

export interface BaseContext {
  existingVenues: ExistingVenues | null;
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

function buildVenueRefMaps(
  existingVenues: ExistingVenues | null,
  incomingVenues: LoadedImportData['venues'],
  retireMissing: boolean,
) {
  const replace = retireMissing && incomingVenues !== null;
  const countryBySlug = new Map(replace ? [] : (existingVenues?.countryBySlug ?? []));
  const timezoneBySlug = new Map(replace ? [] : (existingVenues?.timezoneBySlug ?? []));
  const venueMetaBySlug = new Map<string, VenueRefMeta>();
  if (!replace && existingVenues) {
    for (const [slug, v] of existingVenues.bySlug) {
      venueMetaBySlug.set(slug, { status: v.status, disciplines: v.disciplines });
    }
  }
  for (const row of incomingVenues ?? []) {
    countryBySlug.set(row.data.slug, row.data.country);
    timezoneBySlug.set(row.data.slug, row.data.timezone);
    venueMetaBySlug.set(row.data.slug, { status: row.data.status, disciplines: row.data.discipline });
  }
  return { countryBySlug, timezoneBySlug, venueMetaBySlug };
}

export async function loadAndValidateContext(
  db: Db,
  data: LoadedImportData,
  retireMissing: boolean,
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
  const errors = [
    ...validateSeasonRefs(data.seasonFiles, venueMetaBySlug),
    ...(data.raceSeries && existingSeriesMeta
      ? validateRaceSeriesRefs(data.raceSeries, seriesSlugs, existingSeriesMeta, retireMissing)
      : []),
    ...(data.horseTitles ? validateHorseTitleRefs(data.horseTitles, horseSlugs) : []),
    ...(data.horseJockeys ? validateHorseJockeyRefs(data.horseJockeys, horseSlugs, jockeySlugs) : []),
    ...validateVenueEventRefs(data.venueEventFiles, countryBySlug, horseSlugs),
  ];
  if (errors.length > 0) throw new Error(errors.join('\n'));
  return { existingVenues, existingSeriesMeta, existingHorses, existingJockeys, timezoneBySlug };
}
