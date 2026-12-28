import type { ValidationContext } from './csv-reader.ts';
import { addError, loadCsv } from './csv-reader.ts';
import {
  VENUE_EVENTS_HEADERS,
  validateEventHorseSlugs,
  validateEventRowMeta,
  validateEventRowProse,
  type EventRowOptions,
} from './event-row.ts';
import type { UsScheduleResult } from './us-schedule.ts';

export const MAJOR_US_VENUES = [
  'churchill-downs', 'belmont-park',
  'saratoga', 'keeneland', 'santa-anita', 'del-mar', 'pimlico', 'gulfstream-park',
  'oaklawn-park', 'aqueduct', 'arlington-park', 'monmouth-park', 'laurel-park', 'fair-grounds',
] as const;

const MAJOR_US_SET = new Set<string>(MAJOR_US_VENUES);

// Documented exceptions ONLY when no open non-homepage source verifies a founding year.
export const UNKNOWN_FOUNDING_ALLOWLIST = new Set<string>([
  'oneida-county-fair',
  'arapahoe-park',
  'eastern-montana-fairgrounds',
  'fair-meadows',
  'sweetwater-downs',
  'pocatello-downs',
  'sunray-park',
  'grants-pass-downs',
  'will-rogers-downs',
]);

const CLOSURE_EN_RE =
  /\b(?:closed|closes|closing|shut down|ceased|ended live racing|final race|final day|final meeting|last race|last meeting|demolished|permanently|revoked)\b/i;
const CLOSURE_VI_RE =
  /(?:đóng cửa|ngừng hoạt động|chấm dứt|cuối cùng|phá dỡ|dừng hẳn|thu hồi)/i;

const ROW_OPTIONS: EventRowOptions = {
  file: 'venue-events-us.csv',
  minYear: 1750,
  maxYear: 2027,
  maxSummaryJaChars: 75,
  checkReadability: false,
  rejectBlockedDomain: true,
  checkJaScript: true,
  checkTrimmed: true,
};

export interface VenueEventsUsResult {
  rowCount: number;
  targetVenueCount: number;
  otherGradedCount: number;
  closedVenueCount: number;
  eventCountByVenue: Record<string, number>;
  foundingCountByVenue: Record<string, number>;
  closureCountByVenue: Record<string, number>;
}

function buildTargetSets(schedule: UsScheduleResult): {
  allowedVenues: Set<string>;
  closedVenues: Set<string>;
  otherGradedVenues: Set<string>;
} {
  const allowedVenues = new Set<string>();
  const closedVenues = new Set<string>();
  const otherGradedVenues = new Set<string>();
  for (const slug of schedule.venueSlugs) {
    allowedVenues.add(slug);
    if (schedule.closedVenues.has(slug)) closedVenues.add(slug);
    if (schedule.gradedVenues.has(slug) && !MAJOR_US_SET.has(slug)) otherGradedVenues.add(slug);
  }
  return { allowedVenues, closedVenues, otherGradedVenues };
}

function isClosureEvent(fields: Record<string, string>): boolean {
  if (fields['kind'] === 'founding') return false;
  const en = `${fields['title_en']!} ${fields['summary_en']!}`;
  const vi = `${fields['title_vi']!} ${fields['summary_vi']!}`;
  return CLOSURE_EN_RE.test(en) || CLOSURE_VI_RE.test(vi);
}

function validateUsTotals(
  ctx: ValidationContext,
  allowedVenues: Set<string>,
  closedVenues: Set<string>,
  otherGradedVenues: Set<string>,
  result: VenueEventsUsResult,
): void {
  const file = ROW_OPTIONS.file;
  for (const v of allowedVenues) {
    if ((result.foundingCountByVenue[v] ?? 0) < 1 && !UNKNOWN_FOUNDING_ALLOWLIST.has(v)) {
      addError(ctx, file, null, `Venue "${v}" is missing a founding event.`);
    }
  }
  for (const v of MAJOR_US_VENUES) {
    const cnt = result.eventCountByVenue[v] ?? 0;
    if (cnt < 8) addError(ctx, file, null, `Major venue "${v}" needs >= 8 events, found ${cnt}.`);
  }
  for (const v of otherGradedVenues) {
    const cnt = result.eventCountByVenue[v] ?? 0;
    if (cnt < 4) addError(ctx, file, null, `Graded venue "${v}" needs >= 4 events, found ${cnt}.`);
  }
  for (const v of closedVenues) {
    if ((result.closureCountByVenue[v] ?? 0) < 1) {
      addError(ctx, file, null, `Closed venue "${v}" is missing a closure event.`);
    }
  }
}

export function validateVenueEventsUs(
  ctx: ValidationContext,
  dataDir: string,
  horseSlugs: Set<string>,
  schedule: UsScheduleResult,
): VenueEventsUsResult {
  const { allowedVenues, closedVenues, otherGradedVenues } = buildTargetSets(schedule);
  const result: VenueEventsUsResult = {
    rowCount: 0,
    targetVenueCount: allowedVenues.size,
    otherGradedCount: otherGradedVenues.size,
    closedVenueCount: closedVenues.size,
    eventCountByVenue: {},
    foundingCountByVenue: {},
    closureCountByVenue: {},
  };
  for (const v of allowedVenues) {
    result.eventCountByVenue[v] = 0;
    result.foundingCountByVenue[v] = 0;
    result.closureCountByVenue[v] = 0;
  }

  const csv = loadCsv(ctx, dataDir, ROW_OPTIONS.file, VENUE_EVENTS_HEADERS);
  if (!csv) return result;
  result.rowCount = csv.rows.length;

  const metaState = {
    allowedVenues,
    eventKeys: new Set<string>(),
    eventCountByVenue: result.eventCountByVenue,
    foundingCountByVenue: result.foundingCountByVenue,
  };
  for (const { line, fields } of csv.rows) {
    const venue = fields['venue_slug']!;
    validateEventRowMeta(ctx, line, fields, ROW_OPTIONS, metaState);
    validateEventRowProse(ctx, line, fields, ROW_OPTIONS);
    validateEventHorseSlugs(ctx, ROW_OPTIONS.file, line, fields['horse_slugs']!, horseSlugs);
    if (closedVenues.has(venue) && isClosureEvent(fields)) {
      result.closureCountByVenue[venue] = (result.closureCountByVenue[venue] ?? 0) + 1;
    }
  }
  validateUsTotals(ctx, allowedVenues, closedVenues, otherGradedVenues, result);
  return result;
}
