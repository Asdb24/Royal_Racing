import type { ImporterIssue } from './errors';
import { DISCIPLINE_BY_SOURCE_GROUP, type Discipline } from './rows';
import type { ExistingSeasons } from './season-read';
import type { LoadedSeasonFile } from './types';

export interface VenueRefMeta {
  status: 'active' | 'seasonal' | 'suspended' | 'closed';
  disciplines: readonly Discipline[];
  editedByAdmin?: boolean;
}

export function validateSeasonRefs(
  seasonFiles: readonly LoadedSeasonFile[],
  venueMetaBySlug: ReadonlyMap<string, VenueRefMeta>,
  existingSeasons?: ExistingSeasons | null,
): ImporterIssue[] {
  const issues: ImporterIssue[] = [];
  const seenBySeason = new Map<string, { file: string; line: number }>();
  for (const sf of seasonFiles) {
    const expected = DISCIPLINE_BY_SOURCE_GROUP[sf.sourceGroup];
    for (const row of sf.rows) {
      const slugKey = `${sf.season}|${row.data.slug}`;
      const prev = seenBySeason.get(slugKey);
      if (prev !== undefined) {
        issues.push({
          code: 'DUPLICATE_KEY', file: sf.file, line: row.line, key: row.data.slug,
          firstLine: prev.line, firstFile: prev.file,
        });
      } else {
        seenBySeason.set(slugKey, { file: sf.file, line: row.line });
      }
      const curRace = existingSeasons?.raceByKey.get(`${row.data.slug}|${sf.season}`);
      const meta = venueMetaBySlug.get(row.data.venue_slug);
      const allowAdminVenueKeep = meta?.editedByAdmin === true;
      const unchangedAtVenue =
        allowAdminVenueKeep &&
        curRace !== undefined &&
        curRace.venueSlug === row.data.venue_slug &&
        curRace.onDate === row.data.on_date;
      const unchangedDiscipline = unchangedAtVenue && curRace.discipline === expected;
      if (!meta) {
        issues.push({ code: 'VENUE_NOT_FOUND', file: sf.file, line: row.line, venueSlug: row.data.venue_slug });
      } else if (!unchangedAtVenue && (meta.status === 'closed' || meta.status === 'suspended')) {
        issues.push({ code: 'VENUE_INACTIVE', file: sf.file, line: row.line, venueSlug: row.data.venue_slug, status: meta.status });
      } else if (!unchangedDiscipline && !meta.disciplines.includes(expected)) {
        issues.push({
          code: 'VENUE_DISCIPLINE_MISMATCH', file: sf.file, line: row.line,
          venueSlug: row.data.venue_slug, actual: meta.disciplines.join(';'), expected,
        });
      }
    }
  }
  return issues;
}
