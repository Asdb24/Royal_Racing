import type { ImporterIssue } from './errors';
import type { LoadedVenueEventFile } from './types';
import type { ExistingVenueEvents, VenueEventRecord } from './venue-events';

function eventKey(venueSlug: string, year: number, titleEn: string): string {
  return `${venueSlug}|${year}|${titleEn}`;
}

export function findEventRenameErrors(
  ef: LoadedVenueEventFile,
  existing: ExistingVenueEvents,
  missingKeys: readonly string[],
): ImporterIssue[] {
  const missingByVenueYear = new Map<string, Array<{ event: VenueEventRecord; key: string }>>();
  for (const key of missingKeys) {
    const event = existing.byKey.get(key)!;
    const venueSlug = existing.venueSlugByKey.get(key)!;
    const groupKey = `${venueSlug}|${event.year}`;
    const list = missingByVenueYear.get(groupKey) ?? [];
    list.push({ event, key });
    missingByVenueYear.set(groupKey, list);
  }

  const issues: ImporterIssue[] = [];
  for (const entry of ef.rows) {
    const r = entry.data;
    if (existing.byKey.has(eventKey(r.venue_slug, r.year, r.title_en))) continue;
    const candidates = missingByVenueYear.get(`${r.venue_slug}|${r.year}`) ?? [];
    const match = candidates.find(
      ({ event }) =>
        event.titleJa === r.title_ja ||
        event.titleVi === r.title_vi ||
        (r.on_date !== null && event.onDate === r.on_date) ||
        event.kind === r.kind,
    );
    if (match) {
      issues.push({
        code: 'EVENT_RENAME_DETECTED',
        file: ef.file,
        line: entry.line,
        venueSlug: r.venue_slug,
        year: r.year,
        oldTitle: match.event.titleEn,
        newTitle: r.title_en,
      });
    }
  }
  return issues;
}
