import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { imports } from '@/db/schema';
import { findAdminProtectedRetireBlocks } from './admin-edit-guard';
import { writeAllEntities, type PlannedImport } from './orchestrate-write';
import { executeRetirements } from './retire-exec';
import { checkRetireThresholds, loadMainRaceByDay } from './retire-safety';
import { buildRetireTargets } from './retire-targets';
import type { FileImportReport, ImportReport, LoadedImportData } from './types';

export class DryRunRollback extends Error {
  readonly report: ImportReport;

  constructor(report: ImportReport) {
    super('DRY_RUN_ROLLBACK');
    this.report = report;
  }
}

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
    const abortedFiles = planned.fileReports.map((rep) => ({
      file: rep.file,
      added: 0,
      changed: 0,
      missing: rep.missing,
      retired: [],
    }));
    if (write) await logImports(tdb, abortedFiles, false);
    return { files: abortedFiles, ok: false, blocked: preBlocks };
  }

  const targets = buildRetireTargets(planned);
  const mainRaceByDay = await loadMainRaceByDay(
    tdb,
    targets.races.map((r) => r.raceDayId),
  );
  if (write) await tdb.execute(sql`SAVEPOINT rr_retire_import`);
  await writeAllEntities(tdb, data, planned, nowIso, {
    skipImportsLog: true,
    clearMissingSeriesMeta: true,
  });
  const blocked = await executeRetirements(tdb, targets, mainRaceByDay);

  if (blocked.length > 0) {
    if (write) {
      await tdb.execute(sql`ROLLBACK TO SAVEPOINT rr_retire_import`);
      await tdb.execute(sql`RELEASE SAVEPOINT rr_retire_import`);
    }
    const abortedFiles = planned.fileReports.map((rep) => ({
      file: rep.file,
      added: 0,
      changed: 0,
      missing: rep.missing,
      retired: [],
    }));
    if (write) await logImports(tdb, abortedFiles, false);
    return { files: abortedFiles, ok: false, blocked };
  }

  if (write) await tdb.execute(sql`RELEASE SAVEPOINT rr_retire_import`);
  const reportsWithRetired = planned.fileReports.map((rep) => ({
    ...rep,
    retired: [...rep.missing],
  }));
  if (write) await logImports(tdb, reportsWithRetired, true);
  return { files: reportsWithRetired, ok: true };
}
