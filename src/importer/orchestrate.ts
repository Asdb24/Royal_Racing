import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { imports } from '@/db/schema';
import {
  planHorseJockeys,
  readHorseJockeys,
  validateHorseJockeyRefs,
  writeHorseJockeys,
  type HorseJockeyPlan,
} from './horse-jockeys';
import {
  planHorses,
  planHorseTitles,
  readHorses,
  readHorseTitles,
  validateHorseTitleRefs,
  writeHorses,
  writeHorseTitles,
  type ExistingHorses,
  type HorsePlan,
  type HorseTitlePlan,
} from './horses';
import { planJockeys, readJockeys, writeJockeys, type ExistingJockeys, type JockeyPlan } from './jockeys';
import { planSeasons, readSeasons, validateSeasonRefs, writeSeasons, type ExistingSeasons, type SeasonPlan } from './seasons';
import type { FileImportReport, ImportReport, LoadedImportData } from './types';
import { planVenueEvents, readVenueEvents, validateVenueEventRefs, writeVenueEvents, type ExistingVenueEvents, type VenueEventPlan } from './venue-events';
import { planVenues, readVenues, writeVenues, type ExistingVenues, type VenuePlan } from './venues';

export const IMPORTER_LOCK_KEY = 728391045;

interface BaseContext {
  existingVenues: ExistingVenues | null;
  existingHorses: ExistingHorses | null;
  existingJockeys: ExistingJockeys | null;
  timezoneBySlug: Map<string, string>;
}

interface PlannedImport extends BaseContext {
  venuePlan: VenuePlan | null;
  existingSeasons: ExistingSeasons | null;
  seasonPlan: SeasonPlan | null;
  horsePlan: HorsePlan | null;
  horseTitlePlan: HorseTitlePlan | null;
  jockeyPlan: JockeyPlan | null;
  horseJockeyPlan: HorseJockeyPlan | null;
  existingVenueEvents: ExistingVenueEvents | null;
  venueEventPlan: VenueEventPlan | null;
  fileReports: FileImportReport[];
  hasMissing: boolean;
}

function buildAvailableSlugSet(
  existingSlugs: Iterable<string>,
  incomingSlugs: Iterable<string> | null,
): Set<string> {
  const set = new Set(existingSlugs);
  if (incomingSlugs) {
    for (const slug of incomingSlugs) set.add(slug);
  }
  return set;
}

function pushSimpleReport(
  reports: FileImportReport[],
  file: string,
  plan: { added: number; changed: number; missing: string[] } | null,
): void {
  if (plan) {
    reports.push({ file, added: plan.added, changed: plan.changed, missing: plan.missing });
  }
}

async function loadAndValidateContext(db: Db, data: LoadedImportData): Promise<BaseContext> {
  const needVenues =
    data.venues !== null || data.seasonFiles.length > 0 || data.venueEventFiles.length > 0;
  const needHorses =
    data.horses !== null ||
    data.horseTitles !== null ||
    data.horseJockeys !== null ||
    data.venueEventFiles.length > 0;
  const needJockeys = data.jockeys !== null || data.horseJockeys !== null;

  const existingVenues = needVenues ? await readVenues(db) : null;
  const existingHorses = needHorses ? await readHorses(db) : null;
  const existingJockeys = needJockeys ? await readJockeys(db) : null;

  const countryBySlug = new Map(existingVenues?.countryBySlug ?? []);
  const timezoneBySlug = new Map(existingVenues?.timezoneBySlug ?? []);
  if (data.venues) {
    for (const row of data.venues) {
      countryBySlug.set(row.data.slug, row.data.country);
      timezoneBySlug.set(row.data.slug, row.data.timezone);
    }
  }

  const horseSlugs = buildAvailableSlugSet(
    existingHorses?.bySlug.keys() ?? [],
    data.horses ? data.horses.map((r) => r.data.slug) : null,
  );
  const jockeySlugs = buildAvailableSlugSet(
    existingJockeys?.bySlug.keys() ?? [],
    data.jockeys ? data.jockeys.map((r) => r.data.slug) : null,
  );
  const errors = [
    ...validateSeasonRefs(data.seasonFiles, new Set(countryBySlug.keys())),
    ...(data.horseTitles ? validateHorseTitleRefs(data.horseTitles, horseSlugs) : []),
    ...(data.horseJockeys ? validateHorseJockeyRefs(data.horseJockeys, horseSlugs, jockeySlugs) : []),
    ...validateVenueEventRefs(data.venueEventFiles, countryBySlug, horseSlugs),
  ];
  if (errors.length > 0) {
    throw new Error(errors.join('\n'));
  }

  return { existingVenues, existingHorses, existingJockeys, timezoneBySlug };
}

export async function planAllEntities(db: Db, data: LoadedImportData): Promise<PlannedImport> {
  const ctx = await loadAndValidateContext(db, data);
  const fileReports: FileImportReport[] = [];

  const venuePlan =
    data.venues && ctx.existingVenues ? planVenues(ctx.existingVenues, data.venues) : null;
  pushSimpleReport(fileReports, 'venues.csv', venuePlan);

  const existingSeasons = data.seasonFiles.length > 0 ? await readSeasons(db) : null;
  const seasonPlan = existingSeasons
    ? await planSeasons(db, existingSeasons, data.seasonFiles, ctx.timezoneBySlug)
    : null;
  if (seasonPlan) fileReports.push(...seasonPlan.filePlans.map((fp) => fp.report));

  const horsePlan =
    data.horses && ctx.existingHorses ? planHorses(ctx.existingHorses, data.horses) : null;
  pushSimpleReport(fileReports, 'horses.csv', horsePlan);

  const horseTitlePlan = data.horseTitles
    ? planHorseTitles(await readHorseTitles(db), data.horseTitles)
    : null;
  pushSimpleReport(fileReports, 'horse-titles.csv', horseTitlePlan);

  const jockeyPlan =
    data.jockeys && ctx.existingJockeys ? planJockeys(ctx.existingJockeys, data.jockeys) : null;
  pushSimpleReport(fileReports, 'jockeys.csv', jockeyPlan);

  const horseJockeyPlan = data.horseJockeys
    ? planHorseJockeys(await readHorseJockeys(db), data.horseJockeys)
    : null;
  pushSimpleReport(fileReports, 'horse-jockeys.csv', horseJockeyPlan);

  const existingVenueEvents = data.venueEventFiles.length > 0 ? await readVenueEvents(db) : null;
  const venueEventPlan = existingVenueEvents
    ? planVenueEvents(existingVenueEvents, data.venueEventFiles)
    : null;
  if (venueEventPlan) fileReports.push(...venueEventPlan.filePlans.map((fp) => fp.report));

  return {
    ...ctx,
    venuePlan,
    existingSeasons,
    seasonPlan,
    horsePlan,
    horseTitlePlan,
    jockeyPlan,
    horseJockeyPlan,
    existingVenueEvents,
    venueEventPlan,
    fileReports,
    hasMissing: fileReports.some((f) => f.missing.length > 0),
  };
}

export async function writeAllEntities(
  tx: Db,
  data: LoadedImportData,
  planned: PlannedImport,
): Promise<void> {
  const ensureStands = data.venues !== null || data.seasonFiles.length > 0;
  const writtenVenues = planned.existingVenues
    ? await writeVenues(tx, planned.venuePlan, planned.existingVenues, ensureStands)
    : null;

  if (planned.seasonPlan && planned.existingSeasons && writtenVenues) {
    await writeSeasons(
      tx,
      planned.seasonPlan,
      data.seasonFiles,
      planned.existingSeasons,
      writtenVenues.venueBySlug,
      writtenVenues.standsByVenueId,
      writtenVenues.venuesWithNewStands,
      planned.venuePlan?.changedTimezoneSlugs ?? new Set<string>(),
    );
  }

  const horseIdBySlug = planned.existingHorses
    ? await writeHorses(tx, planned.horsePlan, planned.existingHorses)
    : new Map<string, number>();

  if (planned.horseTitlePlan) {
    await writeHorseTitles(tx, planned.horseTitlePlan, horseIdBySlug);
  }

  const jockeyIdBySlug = planned.existingJockeys
    ? await writeJockeys(tx, planned.jockeyPlan, planned.existingJockeys)
    : new Map<string, number>();

  if (planned.horseJockeyPlan) {
    await writeHorseJockeys(tx, planned.horseJockeyPlan, horseIdBySlug, jockeyIdBySlug);
  }

  if (planned.venueEventPlan && planned.existingVenueEvents && writtenVenues) {
    await writeVenueEvents(
      tx,
      planned.venueEventPlan,
      planned.existingVenueEvents,
      writtenVenues.venueBySlug,
      horseIdBySlug,
    );
  }

  if (planned.fileReports.length > 0) {
    await tx.insert(imports).values(
      planned.fileReports.map((rep) => ({
        file: rep.file,
        added: rep.added,
        changed: rep.changed,
        missing: rep.missing.length,
        ok: true,
      })),
    );
  }
}

export async function runImport(
  db: Db,
  data: LoadedImportData,
  opts: { write: boolean; allowMissing: boolean },
): Promise<ImportReport> {
  if (!opts.write) {
    const planned = await planAllEntities(db, data);
    return { files: planned.fileReports, ok: !planned.hasMissing || opts.allowMissing };
  }

  return db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    await tdb.execute(sql`SELECT pg_advisory_xact_lock(${IMPORTER_LOCK_KEY})`);

    const planned = await planAllEntities(tdb, data);
    if (planned.hasMissing && !opts.allowMissing) {
      if (planned.fileReports.length > 0) {
        await tdb.insert(imports).values(
          planned.fileReports.map((rep) => ({
            file: rep.file,
            added: 0,
            changed: 0,
            missing: rep.missing.length,
            ok: rep.missing.length === 0,
          })),
        );
      }
      return { files: planned.fileReports, ok: false };
    }

    await writeAllEntities(tdb, data, planned);
    return { files: planned.fileReports, ok: true };
  });
}
