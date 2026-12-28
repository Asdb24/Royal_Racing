import type { ValidationContext } from './csv-reader.ts';
import { addError } from './csv-reader.ts';
import {
  SLUG_RE,
  YEAR_RE,
  checkJaProse,
  checkLatinProse,
  checkTextRules,
  isBool,
  isValidDate,
} from './prose-rules.ts';
import { validateSourceUrl } from './source-url.ts';

export const EVENT_KINDS = new Set(['founding', 'record', 'victory', 'shock', 'building']);
const JA_SCRIPT_RE = /[\u3040-\u309f\u30a0-\u30ff\u4e00-\u9fff]/;

export const VENUE_EVENTS_HEADERS = [
  'venue_slug', 'year', 'on_date', 'kind', 'title_en', 'title_ja', 'title_vi',
  'summary_en', 'summary_ja', 'summary_vi', 'body_en', 'body_ja', 'body_vi',
  'featured', 'horse_slugs', 'source_url',
];

export interface EventRowOptions {
  file: string;
  minYear: number;
  maxYear: number;
  maxSummaryJaChars: number;
  checkReadability: boolean;
  rejectBlockedDomain: boolean;
  checkJaScript?: boolean;
  checkTrimmed?: boolean;
}

export interface EventRowMetaState {
  allowedVenues: Set<string>;
  eventKeys: Set<string>;
  eventCountByVenue: Record<string, number>;
  foundingCountByVenue: Record<string, number>;
}

export function validateEventRowMeta(
  ctx: ValidationContext,
  line: number,
  fields: Record<string, string>,
  opts: EventRowOptions,
  state: EventRowMetaState,
): void {
  const { file } = opts;
  const venue = fields['venue_slug']!;
  if (state.allowedVenues.has(venue)) {
    state.eventCountByVenue[venue] = (state.eventCountByVenue[venue] ?? 0) + 1;
  } else {
    addError(ctx, file, line, `Unknown venue_slug "${venue}".`);
  }

  const yearStr = fields['year']!;
  let yearNum = NaN;
  if (!YEAR_RE.test(yearStr)) {
    addError(ctx, file, line, `Invalid year "${yearStr}".`);
  } else {
    yearNum = Number.parseInt(yearStr, 10);
    if (yearNum < opts.minYear || yearNum > opts.maxYear) {
      addError(ctx, file, line, `Out-of-range year "${yearStr}".`);
    }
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
  } else if (kind === 'founding' && state.allowedVenues.has(venue)) {
    state.foundingCountByVenue[venue] = (state.foundingCountByVenue[venue] ?? 0) + 1;
  }

  const key = `${venue}\0${yearStr}\0${fields['title_en']!}`;
  if (state.eventKeys.has(key)) {
    addError(ctx, file, line, `Duplicate (venue_slug, year, title_en): (${venue}, ${yearStr}, ${fields['title_en']!}).`);
  } else {
    state.eventKeys.add(key);
  }
  if (!isBool(fields['featured']!)) {
    addError(ctx, file, line, `Invalid featured boolean "${fields['featured']}".`);
  }
  validateSourceUrl(ctx, file, line, fields['source_url']!, {
    rejectBlockedDomain: opts.rejectBlockedDomain,
  });
}

export function validateEventRowProse(
  ctx: ValidationContext,
  line: number,
  fields: Record<string, string>,
  opts: EventRowOptions,
): void {
  const { file } = opts;
  const requiredCols: Array<{ col: string; lang: 'en' | 'ja' | 'vi' }> = [
    { col: 'title_en', lang: 'en' }, { col: 'title_ja', lang: 'ja' }, { col: 'title_vi', lang: 'vi' },
    { col: 'summary_en', lang: 'en' }, { col: 'summary_ja', lang: 'ja' }, { col: 'summary_vi', lang: 'vi' },
    { col: 'body_en', lang: 'en' }, { col: 'body_ja', lang: 'ja' }, { col: 'body_vi', lang: 'vi' },
  ];
  for (const { col, lang } of requiredCols) {
    const val = fields[col]!;
    if (!val.trim()) addError(ctx, file, line, `${col} is required.`);
    if (opts.checkTrimmed && val !== val.trim()) {
      addError(ctx, file, line, `${col} has leading or trailing whitespace.`);
    }
    if (opts.checkJaScript && lang === 'ja' && val.trim() && !JA_SCRIPT_RE.test(val)) {
      addError(ctx, file, line, `${col} does not contain Japanese script.`);
    }
    checkTextRules(ctx, file, line, col, val, lang, lang === 'vi', opts.checkReadability);
  }

  if (fields['summary_en']!.trim()) checkLatinProse(ctx, file, line, 'summary_en', fields['summary_en']!, 1, 1, 20);
  if (fields['summary_ja']!.trim()) {
    checkJaProse(ctx, file, line, 'summary_ja', fields['summary_ja']!, 1, 1, opts.maxSummaryJaChars);
  }
  if (fields['summary_vi']!.trim()) checkLatinProse(ctx, file, line, 'summary_vi', fields['summary_vi']!, 1, 1, 20);
  if (fields['body_en']!.trim()) checkLatinProse(ctx, file, line, 'body_en', fields['body_en']!, 2, 4, 25);
  if (fields['body_ja']!.trim()) checkJaProse(ctx, file, line, 'body_ja', fields['body_ja']!, 2, 4);
  if (fields['body_vi']!.trim()) checkLatinProse(ctx, file, line, 'body_vi', fields['body_vi']!, 2, 4, 25);
}

export function validateEventHorseSlugs(
  ctx: ValidationContext,
  file: string,
  line: number,
  rawSlugs: string,
  horseSlugs: Set<string>,
): void {
  if (rawSlugs === '') return;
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
