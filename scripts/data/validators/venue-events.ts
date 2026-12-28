import type { ValidationContext } from './csv-reader.ts';
import { addError, loadCsv } from './csv-reader.ts';
import {
  SLUG_RE,
  URL_RE,
  YEAR_RE,
  checkJaProse,
  checkLatinProse,
  checkTextRules,
  isBool,
  isValidDate,
} from './prose-rules.ts';

export const ALLOWED_VENUES = [
  'sapporo', 'hakodate', 'fukushima', 'niigata', 'tokyo', 'nakayama', 'chukyo', 'kyoto',
  'hanshin', 'kokura', 'monbetsu', 'morioka', 'mizusawa', 'urawa', 'funabashi', 'oi',
  'kawasaki', 'kanazawa', 'kasamatsu', 'nagoya', 'sonoda', 'himeji', 'kochi', 'saga',
  'obihiro', 'churchill-downs', 'belmont-park',
] as const;

export const MAJOR_VENUES = [
  'sapporo', 'hakodate', 'fukushima', 'niigata', 'tokyo', 'nakayama', 'chukyo', 'kyoto',
  'hanshin', 'kokura', 'churchill-downs', 'belmont-park',
] as const;

export const EVENT_KINDS = new Set(['founding', 'record', 'victory', 'shock', 'building']);
const ALLOWED_VENUE_SET = new Set<string>(ALLOWED_VENUES);

export const VENUE_EVENTS_HEADERS = [
  'venue_slug', 'year', 'on_date', 'kind', 'title_en', 'title_ja', 'title_vi',
  'summary_en', 'summary_ja', 'summary_vi', 'body_en', 'body_ja', 'body_vi',
  'featured', 'horse_slugs', 'source_url',
];

export interface VenueEventsResult {
  rowCount: number;
  eventCountByVenue: Record<string, number>;
  foundingCountByVenue: Record<string, number>;
}

function validateEventMeta(
  ctx: ValidationContext,
  line: number,
  fields: Record<string, string>,
  eventKeys: Set<string>,
  result: VenueEventsResult,
): void {
  const file = 'venue-events.csv';
  const venue = fields['venue_slug']!;
  if (!ALLOWED_VENUE_SET.has(venue)) {
    addError(ctx, file, line, `Unknown venue_slug "${venue}".`);
  } else {
    result.eventCountByVenue[venue] = (result.eventCountByVenue[venue] ?? 0) + 1;
  }

  const yearStr = fields['year']!;
  let yearNum = NaN;
  if (!YEAR_RE.test(yearStr)) {
    addError(ctx, file, line, `Invalid year "${yearStr}".`);
  } else {
    yearNum = Number.parseInt(yearStr, 10);
    if (yearNum < 1800 || yearNum > 2030) addError(ctx, file, line, `Out-of-range year "${yearStr}".`);
  }

  const onDate = fields['on_date']!;
  if (onDate !== '') {
    const check = isValidDate(onDate);
    if (!check.valid) {
      addError(ctx, file, line, `Invalid calendar date on_date "${onDate}".`);
    } else if (Number.isFinite(yearNum) && check.year !== yearNum) {
      addError(ctx, file, line, `on_date year (${check.year}) does not match year (${yearNum}).`);
    }
  }

  const kind = fields['kind']!;
  if (!EVENT_KINDS.has(kind)) {
    addError(ctx, file, line, `Invalid kind "${kind}".`);
  } else if (kind === 'founding' && ALLOWED_VENUE_SET.has(venue)) {
    result.foundingCountByVenue[venue] = (result.foundingCountByVenue[venue] ?? 0) + 1;
  }

  const key = `${venue}\0${yearStr}\0${fields['title_en']!}`;
  if (eventKeys.has(key)) {
    addError(ctx, file, line, `Duplicate (venue_slug, year, title_en): (${venue}, ${yearStr}, ${fields['title_en']!}).`);
  } else {
    eventKeys.add(key);
  }
  if (!isBool(fields['featured']!)) {
    addError(ctx, file, line, `Invalid featured boolean "${fields['featured']}".`);
  }
  if (!URL_RE.test(fields['source_url']!)) {
    addError(ctx, file, line, `Invalid source_url "${fields['source_url']}".`);
  }
}

function validateEventProse(
  ctx: ValidationContext,
  line: number,
  fields: Record<string, string>,
): void {
  const file = 'venue-events.csv';
  const requiredCols: Array<{ col: string; lang: 'en' | 'ja' | 'vi' }> = [
    { col: 'title_en', lang: 'en' }, { col: 'title_ja', lang: 'ja' }, { col: 'title_vi', lang: 'vi' },
    { col: 'summary_en', lang: 'en' }, { col: 'summary_ja', lang: 'ja' }, { col: 'summary_vi', lang: 'vi' },
    { col: 'body_en', lang: 'en' }, { col: 'body_ja', lang: 'ja' }, { col: 'body_vi', lang: 'vi' },
  ];
  for (const { col, lang } of requiredCols) {
    const val = fields[col]!;
    if (!val.trim()) addError(ctx, file, line, `${col} is required.`);
    checkTextRules(ctx, file, line, col, val, lang, lang === 'vi');
  }

  if (fields['summary_en']!.trim()) checkLatinProse(ctx, file, line, 'summary_en', fields['summary_en']!, 1, 1, 20);
  if (fields['summary_ja']!.trim()) checkJaProse(ctx, file, line, 'summary_ja', fields['summary_ja']!, 1, 1, 75);
  if (fields['summary_vi']!.trim()) checkLatinProse(ctx, file, line, 'summary_vi', fields['summary_vi']!, 1, 1, 20);
  if (fields['body_en']!.trim()) checkLatinProse(ctx, file, line, 'body_en', fields['body_en']!, 2, 4, 25);
  if (fields['body_ja']!.trim()) checkJaProse(ctx, file, line, 'body_ja', fields['body_ja']!, 2, 4);
  if (fields['body_vi']!.trim()) checkLatinProse(ctx, file, line, 'body_vi', fields['body_vi']!, 2, 4, 25);
}

function validateEventHorseSlugs(
  ctx: ValidationContext,
  line: number,
  rawSlugs: string,
  horseSlugs: Set<string>,
): void {
  if (rawSlugs === '') return;
  const file = 'venue-events.csv';
  const seen = new Set<string>();
  for (const slug of rawSlugs.split(';')) {
    if (!slug || !SLUG_RE.test(slug)) {
      addError(ctx, file, line, `Invalid horse_slug "${slug}" in horse_slugs.`);
    } else if (!horseSlugs.has(slug)) {
      addError(ctx, file, line, `Unknown horse_slug "${slug}" in horse_slugs.`);
    } else if (seen.has(slug)) {
      addError(ctx, file, line, `Duplicate horse_slug "${slug}" in horse_slugs.`);
    }
    seen.add(slug);
  }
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
  const eventKeys = new Set<string>();
  for (const { line, fields } of csv.rows) {
    validateEventMeta(ctx, line, fields, eventKeys, result);
    validateEventProse(ctx, line, fields);
    validateEventHorseSlugs(ctx, line, fields['horse_slugs']!, horseSlugs);
  }
  validateEventTotals(ctx, result);
  return result;
}
