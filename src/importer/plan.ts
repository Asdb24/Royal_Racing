import type { Db } from '@/db/client';
import { loadImportDir } from './load';
import { runImport } from './orchestrate';
import type { FileImportReport, ImportReport, RetireBlock } from './types';

export { loadImportDir, type FileImportReport, type ImportReport, type RetireBlock };

export async function importAll(
  db: Db,
  dir: string,
  opts: {
    write: boolean;
    allowMissing?: boolean;
    retireMissing?: boolean;
    keepExisting?: boolean;
    maxRetire?: number;
    overwriteAdminEdits?: boolean;
    now?: Date;
  },
): Promise<ImportReport> {
  const data = loadImportDir(dir);
  return runImport(db, data, {
    write: opts.write,
    allowMissing: opts.allowMissing ?? false,
    retireMissing: opts.retireMissing ?? false,
    keepExisting: opts.keepExisting ?? false,
    maxRetire: opts.maxRetire,
    overwriteAdminEdits: opts.overwriteAdminEdits ?? false,
    now: opts.now,
  });
}
