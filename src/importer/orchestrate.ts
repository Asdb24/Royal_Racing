import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { collectAdminEditConflicts } from './admin-edit-guard';
import { lockImporter } from './lock';
import { planAllEntities } from './orchestrate-plan';
import { writeAllEntities, type PlannedImport } from './orchestrate-write';
import { prelockRaceDaysForImportData } from './prelock';
import { logImports, runRetireTx } from './retire-run';
import { validateMaxRetireOption } from './retire-safety';
import type { AdminEditConflict, FileImportReport, ImportReport, LoadedImportData } from './types';

export { writeAllEntities, type PlannedImport };

export interface RunImportOptions {
  write: boolean;
  allowMissing: boolean;
  retireMissing?: boolean;
  keepExisting?: boolean;
  maxRetire?: number;
  overwriteAdminEdits?: boolean;
  now?: Date;
  /** Caller already locked affected race days in ascending id order before locking users. */
  prelocked?: boolean;
}

function validateImportFlags(opts: Omit<RunImportOptions, 'write'>): void {
  const retireMissing = opts.retireMissing === true;
  const keepExisting = opts.keepExisting === true;
  if (opts.allowMissing && retireMissing) {
    throw new Error('Cannot combine allowMissing and retireMissing');
  }
  if (keepExisting && (opts.allowMissing || retireMissing || opts.overwriteAdminEdits)) {
    throw new Error('Cannot combine keepExisting with allowMissing, retireMissing, or overwriteAdminEdits');
  }
  validateMaxRetireOption(retireMissing, opts.maxRetire);
}

/** Adds what happens to rows an admin edited, so nobody has to find out later. */
function withAdminEdits(report: ImportReport, planned: PlannedImport, keptRows: AdminEditConflict[] = []): ImportReport {
  if (report.blocked && report.blocked.length > 0) return report;
  const kept = [...keptRows, ...planned.raceDayEdits.kept];
  const { lost } = planned.raceDayEdits;
  return {
    ...report,
    ...(kept.length > 0 ? { keptAdminEdits: kept } : {}),
    ...(lost.length > 0 ? { lostAdminEdits: lost } : {}),
  };
}

function keptExistingReport(planned: PlannedImport, adminConflicts: AdminEditConflict[]): ImportReport {
  return withAdminEdits({ files: planned.fileReports, ok: true, keptExisting: true }, planned, adminConflicts);
}

function abortedAdminConflictReport(fileReports: readonly FileImportReport[], adminConflicts: AdminEditConflict[]): ImportReport {
  return {
    files: fileReports.map((rep) => ({ file: rep.file, added: 0, changed: 0, missing: rep.missing })),
    ok: false,
    adminConflicts,
  };
}

export async function runImportDryRunInTx(
  tdb: Db,
  data: LoadedImportData,
  opts: Omit<RunImportOptions, 'write'>,
): Promise<ImportReport> {
  validateImportFlags(opts);
  const retireMissing = opts.retireMissing === true;
  const keepExisting = opts.keepExisting === true;
  const overwriteAdminEdits = opts.overwriteAdminEdits === true;
  const nowIso = (opts.now ?? new Date()).toISOString();

  const planned = await planAllEntities(tdb, data, nowIso, {
    retireMissing,
    keepExisting,
    overwriteAdminEdits,
    lockMovedDays: false,
  });
  const adminConflicts = overwriteAdminEdits ? [] : collectAdminEditConflicts(planned);
  if (keepExisting) {
    return keptExistingReport(planned, adminConflicts);
  }
  if (adminConflicts.length > 0) {
    return abortedAdminConflictReport(planned.fileReports, adminConflicts);
  }
  if (retireMissing) {
    return withAdminEdits(await runRetireTx(tdb, data, planned, nowIso, false, opts.maxRetire, overwriteAdminEdits), planned);
  }
  return withAdminEdits({ files: planned.fileReports, ok: !planned.hasMissing || opts.allowMissing }, planned);
}

export async function runImportInTx(
  tdb: Db,
  data: LoadedImportData,
  opts: RunImportOptions,
): Promise<ImportReport> {
  validateImportFlags(opts);
  const retireMissing = opts.retireMissing === true;
  const keepExisting = opts.keepExisting === true;
  const overwriteAdminEdits = opts.overwriteAdminEdits === true;
  const nowIso = (opts.now ?? new Date()).toISOString();

  await lockImporter(tdb);
  if (opts.write && !opts.prelocked) {
    await prelockRaceDaysForImportData(tdb, {
      seasons: data.seasonFiles.map((f) => f.season),
      venues: data.venues?.map((r) => r.data),
      everyRaceDay: (data.addOns?.length ?? 0) > 0,
    });
  }
  const planned = await planAllEntities(tdb, data, nowIso, {
    retireMissing,
    keepExisting,
    overwriteAdminEdits,
    lockMovedDays: opts.write,
  });
  const adminConflicts = overwriteAdminEdits ? [] : collectAdminEditConflicts(planned);
  if (keepExisting) {
    if (opts.write) await writeAllEntities(tdb, data, planned, nowIso);
    return keptExistingReport(planned, adminConflicts);
  }
  if (adminConflicts.length > 0) {
    const rep = abortedAdminConflictReport(planned.fileReports, adminConflicts);
    if (opts.write) await logImports(tdb, rep.files, false);
    return rep;
  }
  if (retireMissing) {
    return withAdminEdits(await runRetireTx(tdb, data, planned, nowIso, opts.write, opts.maxRetire, overwriteAdminEdits), planned);
  }
  if (planned.hasMissing && !opts.allowMissing) {
    const abortedFiles = planned.fileReports.map((rep) => ({ file: rep.file, added: 0, changed: 0, missing: rep.missing }));
    if (opts.write) await logImports(tdb, abortedFiles, false);
    return { files: abortedFiles, ok: false };
  }
  if (opts.write) await writeAllEntities(tdb, data, planned, nowIso);
  return withAdminEdits({ files: planned.fileReports, ok: true }, planned);
}

export async function runImport(db: Db, data: LoadedImportData, opts: RunImportOptions): Promise<ImportReport> {
  validateImportFlags(opts);
  const retireMissing = opts.retireMissing === true;

  if (!opts.write) {
    if (retireMissing || opts.keepExisting) {
      return db.transaction(async (tx) => {
        const tdb = tx as unknown as Db;
        await tdb.execute(sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`);
        return runImportDryRunInTx(tdb, data, opts);
      });
    }
    return runImportDryRunInTx(db, data, opts);
  }

  return db.transaction((tx) => runImportInTx(tx as unknown as Db, data, opts));
}
