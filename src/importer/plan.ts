import type { Db } from '@/db/client';
import { loadImportDir } from './load';
import { runImport } from './orchestrate';
import type { FileImportReport, ImportReport } from './types';

export { loadImportDir, type FileImportReport, type ImportReport };

export async function importAll(
  db: Db,
  dir: string,
  opts: { write: boolean; allowMissing?: boolean; now?: Date },
): Promise<ImportReport> {
  const data = loadImportDir(dir);
  return runImport(db, data, {
    write: opts.write,
    allowMissing: opts.allowMissing ?? false,
    now: opts.now,
  });
}
