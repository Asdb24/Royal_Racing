import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { imports } from '@/db/schema';
import { findAdminProtectedRetireBlocks } from './admin-edit-guard';
import { writeAllEntities, type PlannedImport } from './orchestrate-write';
import { executeRetirements } from './retire-exec';
import { previewRetirements } from './retire-preview';
import { checkRetireThresholds, loadMainRaceByDay } from './retire-safety';
import { buildRetireTargets } from './retire-targets';
import type { FileImportReport, ImportReport, LoadedImportData } from './types';
import { assertNoFutureOpenDays } from './venues';

export async function logImports(
  tdb: Db,
  files: readonly FileImportReport[],
  ok: boolean,
): Promise<void> {
  if (files.length === 0) return;
  await tdb.insert(imports).values(
    files.map((rep) => ({
      file: rep.file,
      added: rep.added,
      changed: rep.changed,
      missing: rep.missing.length,
      ok,
    })),
  );
}

function nothingWritten(planned: PlannedImport): FileImportReport[] {
  return planned.fileReports.map((rep) => ({
    file: rep.file,
    added: 0,
    changed: 0,
    missing: rep.missing,
    retired: [],
  }));
}

async function runRetirePreview(
  tdb: Db,
  planned: PlannedImport,
  targets: ReturnType<typeof buildRetireTargets>,
  mainRaceByDay: Awaited<ReturnType<typeof loadMainRaceByDay>>,
  nowIso: string,
): Promise<ImportReport> {
  const { blocked, emptiedRaceDayIds } = await previewRetirements(
    tdb,
    planned,
    targets,
    mainRaceByDay,
    nowIso,
  );
  if (blocked.length > 0) {
    return { files: nothingWritten(planned), ok: false, blocked };
  }
  if (planned.venuePlan && planned.existingVenues) {
    await assertNoFutureOpenDays(tdb, planned.venuePlan, planned.existingVenues, nowIso, emptiedRaceDayIds);
  }
  const reportsWithRetired = planned.fileReports.map((rep) => ({
    ...rep,
    retired: [...rep.missing],
  }));
  return { files: reportsWithRetired, ok: true };
}

export async function runRetireTx(
  tdb: Db,
  data: LoadedImportData,
  planned: PlannedImport,
  nowIso: string,
  write: boolean,
  maxRetire?: number,
  overwriteAdminEdits = false,
): Promise<ImportReport> {
  const thresholdBlocks = checkRetireThresholds(planned, maxRetire);
  const adminBlocks = overwriteAdminEdits ? [] : await findAdminProtectedRetireBlocks(tdb, planned);
  const preBlocks = [...thresholdBlocks, ...adminBlocks];
  if (preBlocks.length > 0) {
    const abortedFiles = nothingWritten(planned);
    if (write) await logImports(tdb, abortedFiles, false);
    return { files: abortedFiles, ok: false, blocked: preBlocks };
  }

  const targets = buildRetireTargets(planned);
  const mainRaceByDay = await loadMainRaceByDay(
    tdb,
    targets.races.map((r) => r.raceDayId),
  );
  if (!write) {
    return runRetirePreview(tdb, planned, targets, mainRaceByDay, nowIso);
  }
  await tdb.execute(sql`SAVEPOINT rr_retire_import`);
  await writeAllEntities(tdb, data, planned, nowIso, {
    skipImportsLog: true,
    clearMissingSeriesMeta: true,
    skipVenueStatusCheck: true,
  });
  const blocked = await executeRetirements(tdb, targets, mainRaceByDay, {
    nowIso,
    oldTimezoneBySlug: planned.existingVenues?.timezoneBySlug,
    overwriteAdminEdits,
  });

  if (blocked.length > 0) {
    await tdb.execute(sql`ROLLBACK TO SAVEPOINT rr_retire_import`);
    await tdb.execute(sql`RELEASE SAVEPOINT rr_retire_import`);
    const abortedFiles = nothingWritten(planned);
    await logImports(tdb, abortedFiles, false);
    return { files: abortedFiles, ok: false, blocked };
  }

  if (planned.venuePlan && planned.existingVenues) {
    await assertNoFutureOpenDays(tdb, planned.venuePlan, planned.existingVenues, nowIso);
  }
  await tdb.execute(sql`RELEASE SAVEPOINT rr_retire_import`);
  const reportsWithRetired = planned.fileReports.map((rep) => ({
    ...rep,
    retired: [...rep.missing],
  }));
  await logImports(tdb, reportsWithRetired, true);
  return { files: reportsWithRetired, ok: true };
}
