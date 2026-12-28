import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { planAddOns, readAddOnsState } from './add-ons';
import { planHorseJockeys, readHorseJockeys, validateHorseJockeyRefs } from './horse-jockeys';
import {
  planHorses,
  planHorseTitles,
  readHorses,
  readHorseTitles,
  validateHorseTitleRefs,
  type ExistingHorses,
} from './horses';
import { planJockeys, readJockeys, type ExistingJockeys } from './jockeys';
import { writeAllEntities, type PlannedImport } from './orchestrate-write';
import {
  planRaceSeriesMeta,
  readRaceSeriesMeta,
  validateRaceSeriesRefs,
  type ExistingRaceSeriesMeta,
} from './race-series';
import { DryRunRollback, logImports, runRetireTx } from './retire-run';
import { validateMaxRetireOption } from './retire-safety';
import { planSeasons, readSeasons, validateSeasonRefs, type VenueRefMeta } from './seasons';
import type { FileImportReport, ImportReport, LoadedImportData } from './types';
import { planVenueEvents, readVenueEvents, validateVenueEventRefs } from './venue-events';
import { planVenues, readVenues, type ExistingVenues } from './venues';

export const IMPORTER_LOCK_KEY = 728391045;
export { writeAllEntities, type PlannedImport };

interface BaseContext {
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

function pushSimpleReport(
  reports: FileImportReport[],
  file: string,
  plan: { added: number; changed: number; missing: string[] } | null,
): void {
  if (plan) {
    reports.push({ file, added: plan.added, changed: plan.changed, missing: plan.missing });
  }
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

async function loadAndValidateContext(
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

async function planOptionalAddOns(
  db: Db,
  rows: LoadedImportData['addOns'],
  existingDaysCount: number | undefined,
  fileReports: FileImportReport[],
) {
  if (!rows || rows.length === 0) return { existingAddOns: null, addOnPlan: null };
  const existingAddOns = await readAddOnsState(db);
  const addOnPlan = planAddOns(existingAddOns, rows, existingDaysCount);
  fileReports.push(addOnPlan.report);
  return { existingAddOns, addOnPlan };
}

export async function planAllEntities(
  db: Db,
  data: LoadedImportData,
  nowIso?: string,
  opts?: { retireMissing?: boolean },
): Promise<PlannedImport> {
  const retireMissing = opts?.retireMissing === true;
  const ctx = await loadAndValidateContext(db, data, retireMissing);
  const fileReports: FileImportReport[] = [];

  const venuePlan = data.venues && ctx.existingVenues ? planVenues(ctx.existingVenues, data.venues) : null;
  pushSimpleReport(fileReports, 'venues.csv', venuePlan);

  const existingSeasons = data.seasonFiles.length > 0 ? await readSeasons(db) : null;
  const seasonPlan = existingSeasons
    ? await planSeasons(db, existingSeasons, data.seasonFiles, ctx.timezoneBySlug, venuePlan?.changedTimezones, nowIso)
    : null;
  if (seasonPlan) fileReports.push(...seasonPlan.filePlans.map((fp) => fp.report));

  const raceSeriesPlan = data.raceSeries && ctx.existingSeriesMeta ? planRaceSeriesMeta(ctx.existingSeriesMeta, data.raceSeries) : null;
  pushSimpleReport(fileReports, 'race-series.csv', raceSeriesPlan);

  const horsePlan = data.horses && ctx.existingHorses ? planHorses(ctx.existingHorses, data.horses) : null;
  pushSimpleReport(fileReports, 'horses.csv', horsePlan);

  const existingHorseTitles = data.horseTitles ? await readHorseTitles(db) : null;
  const horseTitlePlan = existingHorseTitles && data.horseTitles ? planHorseTitles(existingHorseTitles, data.horseTitles) : null;
  pushSimpleReport(fileReports, 'horse-titles.csv', horseTitlePlan);

  const jockeyPlan = data.jockeys && ctx.existingJockeys ? planJockeys(ctx.existingJockeys, data.jockeys) : null;
  pushSimpleReport(fileReports, 'jockeys.csv', jockeyPlan);

  const existingHorseJockeys = data.horseJockeys ? await readHorseJockeys(db) : null;
  const horseJockeyPlan = existingHorseJockeys && data.horseJockeys ? planHorseJockeys(existingHorseJockeys, data.horseJockeys) : null;
  pushSimpleReport(fileReports, 'horse-jockeys.csv', horseJockeyPlan);

  const existingVenueEvents = data.venueEventFiles.length > 0 ? await readVenueEvents(db) : null;
  const venueEventPlan = existingVenueEvents ? planVenueEvents(existingVenueEvents, data.venueEventFiles, { retireMissing }) : null;
  if (venueEventPlan) fileReports.push(...venueEventPlan.filePlans.map((fp) => fp.report));

  const incomingDayKeys = new Set<string>();
  for (const fp of seasonPlan?.filePlans ?? []) {
    for (const r of fp.racesToUpsert) {
      const key = `${r.data.venue_slug}|${r.data.on_date}`;
      if (!existingSeasons?.dayIdByKey.has(key)) incomingDayKeys.add(key);
    }
  }
  const newDayCount = incomingDayKeys.size;
  const { existingAddOns, addOnPlan } = await planOptionalAddOns(
    db,
    data.addOns,
    newDayCount > 0 && existingSeasons ? existingSeasons.dayIdByKey.size + newDayCount : undefined,
    fileReports,
  );

  return {
    ...ctx,
    venuePlan, existingSeasons, seasonPlan, raceSeriesPlan,
    horsePlan, existingHorseTitles, horseTitlePlan, jockeyPlan,
    existingHorseJockeyCount: existingHorseJockeys?.size ?? 0,
    horseJockeyPlan, existingVenueEvents, venueEventPlan, existingAddOns, addOnPlan,
    fileReports, hasMissing: fileReports.some((f) => f.missing.length > 0),
  };
}

export async function runImport(
  db: Db,
  data: LoadedImportData,
  opts: { write: boolean; allowMissing: boolean; retireMissing?: boolean; maxRetire?: number; now?: Date },
): Promise<ImportReport> {
  const retireMissing = opts.retireMissing === true;
  if (opts.allowMissing && retireMissing) {
    throw new Error('Cannot combine allowMissing and retireMissing');
  }
  validateMaxRetireOption(retireMissing, opts.maxRetire);
  const nowIso = (opts.now ?? new Date()).toISOString();

  if (retireMissing && !opts.write) {
    try {
      await db.transaction(async (tx) => {
        const tdb = tx as unknown as Db;
        const planned = await planAllEntities(tdb, data, nowIso, { retireMissing: true });
        throw new DryRunRollback(await runRetireTx(tdb, data, planned, nowIso, false, opts.maxRetire));
      });
    } catch (err) {
      if (err instanceof DryRunRollback) return err.report;
      throw err;
    }
  }
  if (!opts.write) {
    const planned = await planAllEntities(db, data, nowIso);
    return { files: planned.fileReports, ok: !planned.hasMissing || opts.allowMissing };
  }

  return db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    await tdb.execute(sql`SELECT pg_advisory_xact_lock(${IMPORTER_LOCK_KEY})`);
    if (retireMissing) {
      const planned = await planAllEntities(tdb, data, nowIso, { retireMissing: true });
      return runRetireTx(tdb, data, planned, nowIso, true, opts.maxRetire);
    }
    const planned = await planAllEntities(tdb, data, nowIso);
    if (planned.hasMissing && !opts.allowMissing) {
      const abortedFiles = planned.fileReports.map((rep) => ({
        file: rep.file, added: 0, changed: 0, missing: rep.missing,
      }));
      await logImports(tdb, abortedFiles, false);
      return { files: abortedFiles, ok: false };
    }
    await writeAllEntities(tdb, data, planned, nowIso);
    return { files: planned.fileReports, ok: true };
  });
}
