import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { planAllEntities } from './orchestrate-plan';
import { writeAllEntities, type PlannedImport } from './orchestrate-write';
import { DryRunRollback, logImports, runRetireTx } from './retire-run';
import { validateMaxRetireOption } from './retire-safety';
import type { ImportReport, LoadedImportData } from './types';

const IMPORTER_LOCK_KEY = 728391045;
export { writeAllEntities, type PlannedImport };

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
