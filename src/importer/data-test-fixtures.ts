import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'csv-parse/sync';

/** Counts the races listed for a season in the data files, without going through the importer. */
export function countSeasonRaces(dataDir: string, season: number): number {
  const dir = path.join(dataDir, 'seasons', String(season));
  return readdirSync(dir)
    .filter((name) => name.endsWith('.csv'))
    .reduce((total, name) => {
      const rows: unknown[] = parse(readFileSync(path.join(dir, name)), { bom: true, columns: true });
      return total + rows.length;
    }, 0);
}
