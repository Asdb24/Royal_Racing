import type { ValidationContext } from './csv-reader.ts';
import { addError, loadCsv } from './csv-reader.ts';
import {
  VENUE_EVENTS_HEADERS,
  validateEventHorseSlugs,
  validateEventRowMeta,
  validateEventRowProse,
  type EventRowOptions,
} from './event-row.ts';

export { EVENT_KINDS, VENUE_EVENTS_HEADERS } from './event-row.ts';

export const ALLOWED_VENUES = [
  'sapporo', 'hakodate', 'fukushima', 'niigata', 'tokyo', 'nakayama', 'chukyo', 'kyoto',
  'hanshin', 'kokura', 'monbetsu', 'morioka', 'mizusawa', 'urawa', 'funabashi', 'oi',
  'kawasaki', 'kanazawa', 'kasamatsu', 'nagoya', 'sonoda', 'himeji', 'kochi', 'saga',
  'obihiro',
] as const;

export const MAJOR_VENUES = [
  'sapporo', 'hakodate', 'fukushima', 'niigata', 'tokyo', 'nakayama', 'chukyo', 'kyoto',
  'hanshin', 'kokura',
] as const;

const ALLOWED_VENUE_SET = new Set<string>(ALLOWED_VENUES);

const ROW_OPTIONS: EventRowOptions = {
  file: 'venue-events.csv',
  minYear: 1800,
  maxYear: 2030,
  maxSummaryJaChars: 75,
  checkReadability: true,
  rejectBlockedDomain: false,
};

export interface VenueEventsResult {
  rowCount: number;
  eventCountByVenue: Record<string, number>;
  foundingCountByVenue: Record<string, number>;
}

function validateEventTotals(ctx: ValidationContext, result: VenueEventsResult): void {
  const file = 'venue-events.csv';
  for (const v of MAJOR_VENUES) {
    if ((result.eventCountByVenue[v] ?? 0) < 8) {
      addError(ctx, file, null, `Major venue "${v}" needs >= 8 events, found ${result.eventCountByVenue[v]}.`);
    }
  }
  for (const v of ALLOWED_VENUES) {
    if ((result.foundingCountByVenue[v] ?? 0) < 1) {
      addError(ctx, file, null, `Venue "${v}" is missing a founding event.`);
    }
  }
  if ((result.eventCountByVenue['himeji'] ?? 0) >= 8) {
    addError(
      ctx,
      file,
      null,
      `Venue "himeji" must have < 8 events (found ${result.eventCountByVenue['himeji']}) per phase-1 e2e requirement.`,
    );
  }
}

export function validateVenueEvents(
  ctx: ValidationContext,
  dataDir: string,
  horseSlugs: Set<string>,
): VenueEventsResult {
  const result: VenueEventsResult = {
    rowCount: 0,
    eventCountByVenue: {},
    foundingCountByVenue: {},
  };
  for (const v of ALLOWED_VENUES) {
    result.eventCountByVenue[v] = 0;
    result.foundingCountByVenue[v] = 0;
  }
  const csv = loadCsv(ctx, dataDir, 'venue-events.csv', VENUE_EVENTS_HEADERS);
  if (!csv) return result;

  result.rowCount = csv.rows.length;
  const metaState = {
    allowedVenues: ALLOWED_VENUE_SET,
    eventKeys: new Set<string>(),
    eventCountByVenue: result.eventCountByVenue,
    foundingCountByVenue: result.foundingCountByVenue,
  };
  for (const { line, fields } of csv.rows) {
    validateEventRowMeta(ctx, line, fields, ROW_OPTIONS, metaState);
    validateEventRowProse(ctx, line, fields, ROW_OPTIONS);
    validateEventHorseSlugs(ctx, ROW_OPTIONS.file, line, fields['horse_slugs']!, horseSlugs);
  }
  validateEventTotals(ctx, result);
  return result;
}
