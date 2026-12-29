import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { collectAdminEditConflicts } from './admin-edit-guard';
import { throwImporterIssues } from './format-vi';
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
import { validateMovedRaceDays } from './season-move-guard';
import { planSeasons, readSeasons, validateSeasonRefs, type VenueRefMeta } from './seasons';
import type { AdminEditConflict, FileImportReport, ImportReport, LoadedImportData } from './types';
import { validateVenueTransitions } from './venue-transitions';
import { planVenueEvents, readVenueEvents, validateVenueEventRefs } from './venue-events';
import { planVenues, readVenues, type ExistingVenues } from './venues';

export const IMPORTER_LOCK_KEY = 728391045;
export { writeAllEntities, type PlannedImport };

export interface RunImportOptions {
  write: boolean;
  allowMissing: boolean;
  retireMissing?: boolean;
  maxRetire?: number;
  overwriteAdminEdits?: boolean;
  now?: Date;
}

interface BaseContext {
  existingVenues: ExistingVenues | null;
  existingSeriesMeta: ExistingRaceSeriesMeta | null;
  existingHorses: ExistingHorses | null;
  existingJockeys: ExistingJockeys | null;
  timezoneBySlug: Map<string, string>;
}

function buildAvailableSlugSet(existingSlugs: Iterable<string>, incomingSlugs: Iterable<string> | null, retireMissing: boolean): Set<string> {
  if (retireMissing && incomingSlugs !== null) return new Set(incomingSlugs);
  const set = new Set(existingSlugs);
  if (incomingSlugs) for (const slug of incomingSlugs) set.add(slug);
  return set;
}

function pushSimpleReport(reports: FileImportReport[], file: string, plan: { added: number; changed: number; missing: string[] } | null): void {
  if (plan) reports.push({ file, added: plan.added, changed: plan.changed, missing: plan.missing });
}

function buildVenueRefMaps(existingVenues: ExistingVenues | null, incomingVenues: LoadedImportData['venues'], retireMissing: boolean) {
  const replace = retireMissing && incomingVenues !== null;
  const countryBySlug = new Map(replace ? [] : (existingVenues?.countryBySlug ?? []));
  const timezoneBySlug = new Map(replace ? [] : (existingVenues?.timezoneBySlug ?? []));
  const venueMetaBySlug = new Map<string, VenueRefMeta>();
  if (!replace && existingVenues) {
    for (const [slug, v] of existingVenues.bySlug) venueMetaBySlug.set(slug, { status: v.status, disciplines: v.disciplines });
  }
  for (const row of incomingVenues ?? []) {
    countryBySlug.set(row.data.slug, row.data.country);
    timezoneBySlug.set(row.data.slug, row.data.timezone);
    venueMetaBySlug.set(row.data.slug, { status: row.data.status, disciplines: row.data.discipline });
  }
  return { countryBySlug, timezoneBySlug, venueMetaBySlug };
}

async function loadAndValidateContext(db: Db, data: LoadedImportData, retireMissing: boolean): Promise<BaseContext> {
  const needVenues = data.venues !== null || data.seasonFiles.length > 0 || data.venueEventFiles.length > 0;
  const needHorses = data.horses !== null || data.horseTitles !== null || data.horseJockeys !== null || data.venueEventFiles.length > 0;
  const needJockeys = data.jockeys !== null || data.horseJockeys !== null;
  const existingVenues = needVenues ? await readVenues(db) : null;
  const existingSeriesMeta = data.raceSeries !== null ? await readRaceSeriesMeta(db) : null;
  const existingHorses = needHorses ? await readHorses(db) : null;
  const existingJockeys = needJockeys ? await readJockeys(db) : null;
  const { countryBySlug, timezoneBySlug, venueMetaBySlug } = buildVenueRefMaps(existingVenues, data.venues, retireMissing);
  const incomingSeasonSeriesSlugs = data.seasonFiles.flatMap((sf) => sf.rows.map((r) => r.data.slug));
  const seriesSlugs = existingSeriesMeta
    ? buildAvailableSlugSet(existingSeriesMeta.bySlug.keys(), data.seasonFiles.length > 0 ? incomingSeasonSeriesSlugs : null, false)
    : new Set<string>();
  const horseSlugs = buildAvailableSlugSet(existingHorses?.bySlug.keys() ?? [], data.horses ? data.horses.map((r) => r.data.slug) : null, retireMissing);
  const jockeySlugs = buildAvailableSlugSet(existingJockeys?.bySlug.keys() ?? [], data.jockeys ? data.jockeys.map((r) => r.data.slug) : null, retireMissing);
  const issues = [
    ...validateSeasonRefs(data.seasonFiles, venueMetaBySlug),
    ...(data.raceSeries && existingSeriesMeta ? validateRaceSeriesRefs(data.raceSeries, seriesSlugs, existingSeriesMeta, retireMissing) : []),
    ...(data.horseTitles ? validateHorseTitleRefs(data.horseTitles, horseSlugs) : []),
    ...(data.horseJockeys ? validateHorseJockeyRefs(data.horseJockeys, horseSlugs, jockeySlugs) : []),
    ...validateVenueEventRefs(data.venueEventFiles, countryBySlug, horseSlugs),
  ];
  if (issues.length > 0) throwImporterIssues(issues);
  return { existingVenues, existingSeriesMeta, existingHorses, existingJockeys, timezoneBySlug };
}

async function planAllEntities(
  db: Db,
  data: LoadedImportData,
  nowIso: string,
  opts: { retireMissing: boolean; overwriteAdminEdits: boolean; lockMovedDays: boolean },
): Promise<PlannedImport> {
  const ctx = await loadAndValidateContext(db, data, opts.retireMissing);
  const fileReports: FileImportReport[] = [];
  const venuePlan = data.venues && ctx.existingVenues ? planVenues(ctx.existingVenues, data.venues, { overwriteAdminEdits: opts.overwriteAdminEdits }) : null;
  if (venuePlan && ctx.existingVenues) {
    const venueIssues = await validateVenueTransitions(db, venuePlan, ctx.existingVenues, nowIso);
    if (venueIssues.length > 0) {
      throwImporterIssues(venueIssues.map(({ line, issue }) => ({ ...issue, file: 'venues.csv', line })));
    }
  }
  pushSimpleReport(fileReports, 'venues.csv', venuePlan);

  const existingSeasons = data.seasonFiles.length > 0 ? await readSeasons(db) : null;
  const seasonPlan = existingSeasons ? await planSeasons(db, existingSeasons, data.seasonFiles, ctx.timezoneBySlug, nowIso) : null;
  if (seasonPlan) {
    const moveIssues = await validateMovedRaceDays(db, seasonPlan.movedRaceDays, { lock: opts.lockMovedDays });
    if (moveIssues.length > 0) throwImporterIssues(moveIssues);
    fileReports.push(...seasonPlan.filePlans.map((fp) => fp.report));
  }

  const raceSeriesPlan = data.raceSeries && ctx.existingSeriesMeta ? planRaceSeriesMeta(ctx.existingSeriesMeta, data.raceSeries) : null;
  pushSimpleReport(fileReports, 'race-series.csv', raceSeriesPlan);
  const horsePlan = data.horses && ctx.existingHorses ? planHorses(ctx.existingHorses, data.horses, { overwriteAdminEdits: opts.overwriteAdminEdits }) : null;
  pushSimpleReport(fileReports, 'horses.csv', horsePlan);
  const existingHorseTitles = data.horseTitles ? await readHorseTitles(db) : null;
  const horseTitlePlan = existingHorseTitles && data.horseTitles ? planHorseTitles(existingHorseTitles, data.horseTitles) : null;
  pushSimpleReport(fileReports, 'horse-titles.csv', horseTitlePlan);
  const jockeyPlan = data.jockeys && ctx.existingJockeys ? planJockeys(ctx.existingJockeys, data.jockeys, { overwriteAdminEdits: opts.overwriteAdminEdits }) : null;
  pushSimpleReport(fileReports, 'jockeys.csv', jockeyPlan);
  const existingHorseJockeys = data.horseJockeys ? await readHorseJockeys(db) : null;
  const horseJockeyPlan = existingHorseJockeys && data.horseJockeys ? planHorseJockeys(existingHorseJockeys, data.horseJockeys) : null;
  pushSimpleReport(fileReports, 'horse-jockeys.csv', horseJockeyPlan);
  const existingVenueEvents = data.venueEventFiles.length > 0 ? await readVenueEvents(db) : null;
  const venueEventPlan = existingVenueEvents
    ? planVenueEvents(existingVenueEvents, data.venueEventFiles, { retireMissing: opts.retireMissing, overwriteAdminEdits: opts.overwriteAdminEdits })
    : null;
  if (venueEventPlan) fileReports.push(...venueEventPlan.filePlans.map((fp) => fp.report));

  return {
    ...ctx, venuePlan, existingSeasons, seasonPlan, raceSeriesPlan, horsePlan, existingHorseTitles, horseTitlePlan,
    jockeyPlan, existingHorseJockeyCount: existingHorseJockeys?.size ?? 0, horseJockeyPlan, existingVenueEvents, venueEventPlan,
    fileReports, hasMissing: fileReports.some((f) => f.missing.length > 0),
  };
}

function abortedAdminConflictReport(fileReports: readonly FileImportReport[], adminConflicts: AdminEditConflict[]): ImportReport {
  return {
    files: fileReports.map((rep) => ({ file: rep.file, added: 0, changed: 0, missing: rep.missing })),
    ok: false,
    adminConflicts,
  };
}

export async function runImportInTx(
  tdb: Db,
  data: LoadedImportData,
  opts: RunImportOptions,
): Promise<ImportReport> {
  const retireMissing = opts.retireMissing === true;
  const overwriteAdminEdits = opts.overwriteAdminEdits === true;
  const nowIso = (opts.now ?? new Date()).toISOString();

  await tdb.execute(sql`SELECT pg_advisory_xact_lock(${IMPORTER_LOCK_KEY})`);
  const planned = await planAllEntities(tdb, data, nowIso, {
    retireMissing,
    overwriteAdminEdits,
    lockMovedDays: opts.write,
  });
  const adminConflicts = overwriteAdminEdits ? [] : collectAdminEditConflicts(planned);
  if (adminConflicts.length > 0) {
    const rep = abortedAdminConflictReport(planned.fileReports, adminConflicts);
    if (opts.write) await logImports(tdb, rep.files, false);
    return rep;
  }
  if (retireMissing) {
    return runRetireTx(tdb, data, planned, nowIso, opts.write, opts.maxRetire, overwriteAdminEdits);
  }
  if (planned.hasMissing && !opts.allowMissing) {
    const abortedFiles = planned.fileReports.map((rep) => ({ file: rep.file, added: 0, changed: 0, missing: rep.missing }));
    if (opts.write) await logImports(tdb, abortedFiles, false);
    return { files: abortedFiles, ok: false };
  }
  if (opts.write) await writeAllEntities(tdb, data, planned, nowIso);
  return { files: planned.fileReports, ok: true };
}

export async function runImport(db: Db, data: LoadedImportData, opts: RunImportOptions): Promise<ImportReport> {
  const retireMissing = opts.retireMissing === true;
  const overwriteAdminEdits = opts.overwriteAdminEdits === true;
  if (opts.allowMissing && retireMissing) throw new Error('Cannot combine allowMissing and retireMissing');
  validateMaxRetireOption(retireMissing, opts.maxRetire);
  const nowIso = (opts.now ?? new Date()).toISOString();

  if (retireMissing && !opts.write) {
    try {
      await db.transaction(async (tx) => {
        const tdb = tx as unknown as Db;
        const planned = await planAllEntities(tdb, data, nowIso, { retireMissing: true, overwriteAdminEdits, lockMovedDays: false });
        const adminConflicts = overwriteAdminEdits ? [] : collectAdminEditConflicts(planned);
        if (adminConflicts.length > 0) throw new DryRunRollback(abortedAdminConflictReport(planned.fileReports, adminConflicts));
        throw new DryRunRollback(await runRetireTx(tdb, data, planned, nowIso, false, opts.maxRetire, overwriteAdminEdits));
      });
    } catch (err) {
      if (err instanceof DryRunRollback) return err.report;
      throw err;
    }
  }
  if (!opts.write) {
    const planned = await planAllEntities(db, data, nowIso, { retireMissing: false, overwriteAdminEdits, lockMovedDays: false });
    const adminConflicts = overwriteAdminEdits ? [] : collectAdminEditConflicts(planned);
    if (adminConflicts.length > 0) return abortedAdminConflictReport(planned.fileReports, adminConflicts);
    return { files: planned.fileReports, ok: !planned.hasMissing || opts.allowMissing };
  }

  return db.transaction((tx) => runImportInTx(tx as unknown as Db, data, opts));
}
