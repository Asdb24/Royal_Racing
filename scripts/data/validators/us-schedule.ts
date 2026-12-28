import type { ValidationContext } from './csv-reader.ts';
import { addError, loadCsv } from './csv-reader.ts';
import { SLUG_RE, isValidDate } from './prose-rules.ts';
import { validateSourceUrl } from './source-url.ts';

export const US_VENUES_HEADERS = [
  'slug', 'name_en', 'name_ja', 'country', 'region', 'timezone',
  'lat', 'lng', 'surface', 'direction', 'discipline', 'organiser',
  'status', 'circumference_m', 'source_url',
];

export const US_RACES_HEADERS = [
  'slug', 'name_en', 'name_ja', 'venue_slug', 'on_date', 'date_status',
  'grade', 'pending_grade', 'surface', 'distance_m', 'obstacle',
  'start_local', 'source_url',
];

export interface UsScheduleResult {
  venuesRowCount: number;
  gradedRowCount: number;
  listedRowCount: number;
  venueSlugs: Set<string>;
  closedVenues: Set<string>;
  gradedVenues: Set<string>;
}

const VALID_SURFACES = new Set(['dirt', 'turf', 'both']);
const VALID_DIRECTIONS = new Set(['left', 'right', 'straight']);
const VALID_DISCIPLINES = new Set(['gallop', 'harness', 'banei']);
const VALID_STATUSES = new Set(['active', 'seasonal', 'suspended', 'closed']);
const VALID_DATE_STATUSES = new Set(['confirmed', 'tentative']);
const VALID_RACE_SURFACES = new Set(['dirt', 'turf']);

function validateUsVenueRow(
  ctx: ValidationContext,
  line: number,
  fields: Record<string, string>,
  result: UsScheduleResult,
): void {
  const file = 'venues-us.csv';
  const slug = fields['slug']!;
  if (!SLUG_RE.test(slug) || slug.includes('racecourse')) {
    addError(ctx, file, line, `Invalid venue slug "${slug}".`);
  } else if (result.venueSlugs.has(slug)) {
    addError(ctx, file, line, `Duplicate venue slug "${slug}".`);
  } else {
    result.venueSlugs.add(slug);
    if (fields['status'] === 'closed') result.closedVenues.add(slug);
  }
  if (!fields['name_en']!.trim()) addError(ctx, file, line, 'name_en is required.');
  if (fields['country'] !== 'US') addError(ctx, file, line, `country must be US (got "${fields['country']}").`);
  if (fields['organiser'] !== 'US') addError(ctx, file, line, `organiser must be US (got "${fields['organiser']}").`);
  if (!VALID_SURFACES.has(fields['surface']!)) addError(ctx, file, line, `Invalid surface "${fields['surface']}".`);
  if (!VALID_DIRECTIONS.has(fields['direction']!)) addError(ctx, file, line, `Invalid direction "${fields['direction']}".`);
  if (!VALID_DISCIPLINES.has(fields['discipline']!)) addError(ctx, file, line, `Invalid discipline "${fields['discipline']}".`);
  if (!VALID_STATUSES.has(fields['status']!)) addError(ctx, file, line, `Invalid status "${fields['status']}".`);
  validateSourceUrl(ctx, file, line, fields['source_url']!, { rejectBlockedDomain: true });
}

function validateUsRaceRow(
  ctx: ValidationContext,
  file: string,
  line: number,
  fields: Record<string, string>,
  allowedGrades: Set<string>,
  seenRaceSlugs: Set<string>,
  result: UsScheduleResult,
  trackGradedVenue: boolean,
): void {
  const slug = fields['slug']!;
  if (!SLUG_RE.test(slug)) {
    addError(ctx, file, line, `Invalid race slug "${slug}".`);
  } else if (seenRaceSlugs.has(slug)) {
    addError(ctx, file, line, `Duplicate race slug "${slug}".`);
  } else {
    seenRaceSlugs.add(slug);
  }
  const venue = fields['venue_slug']!;
  if (!result.venueSlugs.has(venue)) {
    addError(ctx, file, line, `Unknown venue_slug "${venue}".`);
  } else if (result.closedVenues.has(venue)) {
    addError(ctx, file, line, `Race "${slug}" assigned to closed venue "${venue}".`);
  } else if (trackGradedVenue) {
    result.gradedVenues.add(venue);
  }
  if (!isValidDate(fields['on_date']!).valid) addError(ctx, file, line, `Invalid on_date "${fields['on_date']}".`);
  if (!VALID_DATE_STATUSES.has(fields['date_status']!)) addError(ctx, file, line, `Invalid date_status "${fields['date_status']}".`);
  if (!allowedGrades.has(fields['grade']!)) addError(ctx, file, line, `Invalid grade "${fields['grade']}".`);
  if (!VALID_RACE_SURFACES.has(fields['surface']!)) addError(ctx, file, line, `Invalid surface "${fields['surface']}".`);
  if (fields['obstacle'] !== 'false') addError(ctx, file, line, `obstacle must be false (got "${fields['obstacle']}").`);
  validateSourceUrl(ctx, file, line, fields['source_url']!, { rejectBlockedDomain: true });
}

export function validateUsSchedule(ctx: ValidationContext, dataDir: string): UsScheduleResult {
  const result: UsScheduleResult = {
    venuesRowCount: 0,
    gradedRowCount: 0,
    listedRowCount: 0,
    venueSlugs: new Set<string>(),
    closedVenues: new Set<string>(),
    gradedVenues: new Set<string>(),
  };

  const venuesCsv = loadCsv(ctx, dataDir, 'venues-us.csv', US_VENUES_HEADERS);
  if (venuesCsv) {
    result.venuesRowCount = venuesCsv.rows.length;
    for (const { line, fields } of venuesCsv.rows) {
      validateUsVenueRow(ctx, line, fields, result);
    }
  }

  const seenRaceSlugs = new Set<string>();
  const gradedFile = 'seasons/2027/us-graded.csv';
  const gradedCsv = loadCsv(ctx, dataDir, gradedFile, US_RACES_HEADERS);
  if (gradedCsv) {
    result.gradedRowCount = gradedCsv.rows.length;
    const grades = new Set(['G1', 'G2', 'G3']);
    for (const { line, fields } of gradedCsv.rows) {
      validateUsRaceRow(ctx, gradedFile, line, fields, grades, seenRaceSlugs, result, true);
    }
  }

  const listedFile = 'seasons/2027/us-listed.csv';
  const listedCsv = loadCsv(ctx, dataDir, listedFile, US_RACES_HEADERS);
  if (listedCsv) {
    result.listedRowCount = listedCsv.rows.length;
    const grades = new Set(['L']);
    for (const { line, fields } of listedCsv.rows) {
      validateUsRaceRow(ctx, listedFile, line, fields, grades, seenRaceSlugs, result, false);
    }
  }

  return result;
}
