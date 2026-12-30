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
  maxRetire?: number;
  overwriteAdminEdits?: boolean;
  now?: Date;
  /** Caller already locked affected race days in ascending id order before locking users. */
  prelocked?: boolean;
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
  const retireMissing = opts.retireMissing === true;
  const overwriteAdminEdits = opts.overwriteAdminEdits === true;
  if (opts.allowMissing && retireMissing) throw new Error('Cannot combine allowMissing and retireMissing');
  validateMaxRetireOption(retireMissing, opts.maxRetire);
  const nowIso = (opts.now ?? new Date()).toISOString();

  if (retireMissing) await lockImporter(tdb);
  const planned = await planAllEntities(tdb, data, nowIso, {
    retireMissing,
    overwriteAdminEdits,
    lockMovedDays: false,
  });
  const adminConflicts = overwriteAdminEdits ? [] : collectAdminEditConflicts(planned);
  if (adminConflicts.length > 0) {
    return abortedAdminConflictReport(planned.fileReports, adminConflicts);
  }
  if (retireMissing) {
    return runRetireTx(tdb, data, planned, nowIso, false, opts.maxRetire, overwriteAdminEdits);
  }
  return { files: planned.fileReports, ok: !planned.hasMissing || opts.allowMissing };
}

export async function runImportInTx(
  tdb: Db,
  data: LoadedImportData,
  opts: RunImportOptions,
): Promise<ImportReport> {
  const retireMissing = opts.retireMissing === true;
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
  if (opts.allowMissing && retireMissing) throw new Error('Cannot combine allowMissing and retireMissing');
  validateMaxRetireOption(retireMissing, opts.maxRetire);

  if (!opts.write) {
    if (retireMissing) {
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
