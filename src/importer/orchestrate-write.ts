import type { Db } from '@/db/client';
import { imports } from '@/db/schema';
import { writeAddOns, type AddOnPlan, type ExistingAddOnsState } from './add-ons';
import {
  writeHorseJockeys,
  type HorseJockeyPlan,
} from './horse-jockeys';
import {
  writeHorses,
  writeHorseTitles,
  type ExistingHorses,
  type ExistingHorseTitle,
  type HorsePlan,
  type HorseTitlePlan,
} from './horses';
import { writeJockeys, type ExistingJockeys, type JockeyPlan } from './jockeys';
import {
  writeRaceSeriesMeta,
  type ExistingRaceSeriesMeta,
  type RaceSeriesPlan,
} from './race-series';
import type { RaceDayEditReport } from './race-day-admin-edits';
import { syncRaceDayDateStatuses } from './race-day-status-sync';
import { writeSeasons, type ExistingSeasons, type SeasonPlan } from './seasons';
import { recalculateVenueTimezones } from './timezone-recalc';
import type { FileImportReport, LoadedImportData } from './types';
import { bumpVersionsOfMovedVenues } from './venue-country-version';
import {
  writeVenueEvents,
  type ExistingVenueEvents,
  type VenueEventPlan,
} from './venue-events';
import { assertNoFutureOpenDays, writeVenues, type ExistingVenues, type VenuePlan } from './venues';

export interface PlannedImport {
  existingVenues: ExistingVenues | null;
  existingHorses: ExistingHorses | null;
  existingJockeys: ExistingJockeys | null;
  timezoneBySlug: Map<string, string>;
  venuePlan: VenuePlan | null;
  existingSeasons: ExistingSeasons | null;
  seasonPlan: SeasonPlan | null;
  existingSeriesMeta: ExistingRaceSeriesMeta | null;
  raceSeriesPlan: RaceSeriesPlan | null;
  horsePlan: HorsePlan | null;
  existingHorseTitles: Map<string, ExistingHorseTitle> | null;
  horseTitlePlan: HorseTitlePlan | null;
  jockeyPlan: JockeyPlan | null;
  existingHorseJockeyCount: number;
  horseJockeyPlan: HorseJockeyPlan | null;
  existingVenueEvents: ExistingVenueEvents | null;
  venueEventPlan: VenueEventPlan | null;
  existingAddOns?: ExistingAddOnsState | null;
  addOnPlan?: AddOnPlan | null;
  fileReports: FileImportReport[];
  hasMissing: boolean;
  overwriteAdminEdits: boolean;
  raceDayEdits: RaceDayEditReport;
}

async function writeCatalogEntities(
  tx: Db,
  planned: PlannedImport,
  writtenVenues: Awaited<ReturnType<typeof writeVenues>> | null,
): Promise<void> {
  const horseIdBySlug = planned.existingHorses
    ? await writeHorses(tx, planned.horsePlan, planned.existingHorses)
    : new Map<string, number>();
  if (planned.horseTitlePlan) await writeHorseTitles(tx, planned.horseTitlePlan, horseIdBySlug);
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
}

async function writeSeasonsAndSyncStatuses(
  tx: Db,
  data: LoadedImportData,
  planned: PlannedImport,
  writtenVenues: Awaited<ReturnType<typeof writeVenues>>,
): Promise<void> {
  await writeSeasons(
    tx,
    planned.seasonPlan!,
    data.seasonFiles,
    planned.existingSeasons!,
    writtenVenues.venueBySlug,
    writtenVenues.standsByVenueId,
    writtenVenues.venuesWithNewStands,
    planned.venuePlan?.changedTimezoneSlugs ?? new Set<string>(),
    planned.existingVenues?.timezoneBySlug,
    planned.overwriteAdminEdits,
  );
  const retiring = planned.seasonPlan!.retiringRaceKeys;
  const retiringRaceIds = planned.existingSeasons!.races.filter((race) => retiring?.has(`${race.seriesSlug}|${race.season}`)).map((race) => race.id);
  await syncRaceDayDateStatuses(tx, [...new Set(data.seasonFiles.map((file) => file.season))], retiringRaceIds);
}

export async function writeAllEntities(
  tx: Db,
  data: LoadedImportData,
  planned: PlannedImport,
  nowIso: string = new Date().toISOString(),
  opts?: {
    skipImportsLog?: boolean;
    clearMissingSeriesMeta?: boolean;
    /** The caller still has races to remove and runs `assertNoFutureOpenDays` itself. */
    skipVenueStatusCheck?: boolean;
  },
): Promise<void> {
  const ensureStands = data.venues !== null || data.seasonFiles.length > 0;
  const writtenVenues = planned.existingVenues
    ? await writeVenues(tx, planned.venuePlan, planned.existingVenues, ensureStands)
    : null;
  if (planned.venuePlan && planned.existingVenues) await bumpVersionsOfMovedVenues(tx, planned.venuePlan, planned.existingVenues);
  if (writtenVenues && planned.venuePlan && planned.venuePlan.changedTimezones.size > 0) {
    await recalculateVenueTimezones(
      tx,
      planned.venuePlan.changedTimezones,
      writtenVenues.venueBySlug,
      nowIso,
    );
  }
  if (planned.seasonPlan && planned.existingSeasons && writtenVenues) {
    await writeSeasonsAndSyncStatuses(tx, data, planned, writtenVenues);
  }
  if (!opts?.skipVenueStatusCheck && planned.venuePlan && planned.existingVenues) {
    await assertNoFutureOpenDays(tx, planned.venuePlan, planned.existingVenues, nowIso);
  }
  if (planned.raceSeriesPlan) {
    await writeRaceSeriesMeta(tx, planned.raceSeriesPlan, opts?.clearMissingSeriesMeta === true);
  }
  await writeCatalogEntities(tx, planned, writtenVenues);
  if (planned.addOnPlan && planned.existingAddOns && data.addOns) {
    await writeAddOns(tx, planned.addOnPlan, data.addOns, planned.existingAddOns);
  }
  if (!opts?.skipImportsLog && planned.fileReports.length > 0) {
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
