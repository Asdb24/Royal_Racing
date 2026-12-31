import type { Db } from '@/db/client';
import { planAddOns, readAddOnsState } from './add-ons';
import { throwImporterIssues } from './format-vi';
import { planHorseJockeys, readHorseJockeys } from './horse-jockeys';
import { planHorses, planHorseTitles, readHorseTitles } from './horses';
import { planJockeys } from './jockeys';
import { loadAndValidateContext, type BaseContext } from './orchestrate-context';
import type { PlannedImport } from './orchestrate-write';
import { reportRaceDayEdits } from './race-day-admin-edits';
import { isRaceDayLocked } from './race-day-lock';
import { planRaceSeriesMeta } from './race-series';
import { validateMovedRaceDays } from './season-move-guard';
import type { ExistingDayInfo } from './season-read';
import { planSeasons, type ExistingSeasons } from './seasons';
import type { FileImportReport, LoadedImportData } from './types';
import { planVenueEvents, readVenueEvents } from './venue-events';
import { missingRaceKeys, throwVenueTransitionIssues, validateVenueTransitions } from './venue-transitions';
import { planVenues } from './venues';

export interface PlanOptions {
  retireMissing: boolean;
  overwriteAdminEdits: boolean;
  keepExisting?: boolean;
  /** Set by a run that writes: keeps sales out of the days whose races move. */
  lockMovedDays: boolean;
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

async function planEventFiles(db: Db, data: LoadedImportData, opts: PlanOptions) {
  if (data.venueEventFiles.length === 0) return { existingVenueEvents: null, venueEventPlan: null };
  const existingVenueEvents = await readVenueEvents(db);
  const venueEventPlan = planVenueEvents(existingVenueEvents, data.venueEventFiles, opts);
  return { existingVenueEvents, venueEventPlan };
}

function countNewRaceDays(
  existing: ExistingSeasons | null,
  plan: Awaited<ReturnType<typeof planSeasons>> | null,
): number {
  const newKeys = new Set<string>();
  for (const file of plan?.filePlans ?? []) {
    for (const race of file.racesToUpsert) {
      const key = `${race.data.venue_slug}|${race.data.on_date}`;
      if (!existing?.dayIdByKey.has(key)) newKeys.add(key);
    }
  }
  return newKeys.size;
}

function isDayOver(day: ExistingDayInfo, ctx: BaseContext, nowIso: string): boolean {
  const newTimezone = ctx.timezoneBySlug.get(day.venueSlug)!;
  const oldTimezone = ctx.existingVenues?.timezoneBySlug.get(day.venueSlug) ?? newTimezone;
  return isRaceDayLocked({ onDate: day.onDate, status: day.status, oldTimezone, newTimezone, nowIso });
}

async function planVenuesAndSeasons(
  db: Db,
  data: LoadedImportData,
  ctx: BaseContext,
  nowIso: string,
  opts: PlanOptions,
) {
  const venuePlan = data.venues && ctx.existingVenues ? planVenues(ctx.existingVenues, data.venues, opts) : null;
  const existingSeasons = ctx.existingSeasons;
  const seasonPlan = existingSeasons
    ? await planSeasons(
        db,
        existingSeasons,
        data.seasonFiles,
        ctx.timezoneBySlug,
        nowIso,
        ctx.existingVenues?.timezoneBySlug,
      )
    : null;
  const moveIssues = await validateMovedRaceDays(db, seasonPlan?.movedRaceDays ?? [], { lock: opts.lockMovedDays });
  if (moveIssues.length > 0) throwImporterIssues(moveIssues);
  const retiringRaceKeys = opts.retireMissing ? missingRaceKeys(seasonPlan) : new Set<string>();
  if (venuePlan && ctx.existingVenues) {
    const issues = await validateVenueTransitions(db, venuePlan, ctx.existingVenues, nowIso, {
      seasonFiles: data.seasonFiles,
      existingSeasons,
      retiringRaceKeys,
    });
    throwVenueTransitionIssues(issues);
  }
  const raceDayEdits = existingSeasons && seasonPlan
    ? reportRaceDayEdits({
        seasonFiles: data.seasonFiles,
        existing: existingSeasons,
        movedRaceDays: seasonPlan.movedRaceDays,
        retiringRaceKeys,
        isOver: (day) => isDayOver(day, ctx, nowIso),
        overwriteAdminEdits: opts.overwriteAdminEdits,
      })
    : { kept: [], lost: [] };
  return { venuePlan, existingSeasons, seasonPlan: seasonPlan && { ...seasonPlan, retiringRaceKeys }, raceDayEdits };
}

export async function planAllEntities(
  db: Db,
  data: LoadedImportData,
  nowIso: string,
  opts: PlanOptions,
): Promise<PlannedImport> {
  const ctx = await loadAndValidateContext(db, data, opts.retireMissing, opts.keepExisting === true);
  const fileReports: FileImportReport[] = [];

  const venueSeason = await planVenuesAndSeasons(db, data, ctx, nowIso, opts);
  const { venuePlan, existingSeasons, seasonPlan } = venueSeason;
  pushSimpleReport(fileReports, 'venues.csv', venuePlan);
  if (seasonPlan) fileReports.push(...seasonPlan.filePlans.map((fp) => fp.report));

  const raceSeriesPlan =
    data.raceSeries && ctx.existingSeriesMeta
      ? planRaceSeriesMeta(ctx.existingSeriesMeta, data.raceSeries)
      : null;
  pushSimpleReport(fileReports, 'race-series.csv', raceSeriesPlan);

  const horsePlan = data.horses && ctx.existingHorses ? planHorses(ctx.existingHorses, data.horses, opts) : null;
  pushSimpleReport(fileReports, 'horses.csv', horsePlan);

  const existingHorseTitles = data.horseTitles ? await readHorseTitles(db) : null;
  const horseTitlePlan = existingHorseTitles && data.horseTitles ? planHorseTitles(existingHorseTitles, data.horseTitles) : null;
  pushSimpleReport(fileReports, 'horse-titles.csv', horseTitlePlan);

  const jockeyPlan = data.jockeys && ctx.existingJockeys ? planJockeys(ctx.existingJockeys, data.jockeys, opts) : null;
  pushSimpleReport(fileReports, 'jockeys.csv', jockeyPlan);

  const existingHorseJockeys = data.horseJockeys ? await readHorseJockeys(db) : null;
  const horseJockeyPlan = existingHorseJockeys && data.horseJockeys ? planHorseJockeys(existingHorseJockeys, data.horseJockeys) : null;
  pushSimpleReport(fileReports, 'horse-jockeys.csv', horseJockeyPlan);

  const { existingVenueEvents, venueEventPlan } = await planEventFiles(db, data, opts);
  if (venueEventPlan) fileReports.push(...venueEventPlan.filePlans.map((fp) => fp.report));

  const newDayCount = countNewRaceDays(existingSeasons, seasonPlan);
  const { existingAddOns, addOnPlan } = await planOptionalAddOns(
    db,
    data.addOns,
    newDayCount > 0 && existingSeasons ? existingSeasons.dayIdByKey.size + newDayCount : undefined,
    fileReports,
  );

  return {
    ...ctx,
    ...venueSeason,
    raceSeriesPlan,
    horsePlan,
    existingHorseTitles,
    horseTitlePlan,
    jockeyPlan,
    existingHorseJockeyCount: existingHorseJockeys?.size ?? 0,
    horseJockeyPlan,
    existingVenueEvents,
    venueEventPlan,
    existingAddOns,
    addOnPlan,
    fileReports,
    hasMissing: fileReports.some((f) => f.missing.length > 0),
    overwriteAdminEdits: opts.overwriteAdminEdits,
  };
}
