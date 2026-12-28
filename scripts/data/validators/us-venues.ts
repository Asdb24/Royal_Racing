import type { ValidationContext } from './csv-reader.ts';
import { loadCsv } from './csv-reader.ts';

export interface UsVenues {
  venueSlugs: Set<string>;
  closedVenues: Set<string>;
  gradedVenues: Set<string>;
}

/** Field-level checks of these two files belong to `npm run data:check`. */
export function readUsVenues(ctx: ValidationContext, dataDir: string): UsVenues {
  const result: UsVenues = {
    venueSlugs: new Set<string>(),
    closedVenues: new Set<string>(),
    gradedVenues: new Set<string>(),
  };
  for (const { fields } of loadCsv(ctx, dataDir, 'venues.csv')?.rows ?? []) {
    if (fields['country'] !== 'US') continue;
    result.venueSlugs.add(fields['slug']!);
    if (fields['status'] === 'closed') result.closedVenues.add(fields['slug']!);
  }
  for (const { fields } of loadCsv(ctx, dataDir, 'seasons/2027/us-graded.csv')?.rows ?? []) {
    result.gradedVenues.add(fields['venue_slug']!);
  }
  return result;
}
