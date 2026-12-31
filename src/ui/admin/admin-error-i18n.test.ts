import { describe, expect, it } from 'vitest';
import enAdmin from '../../../messages/en/admin.json';
import jaAdmin from '../../../messages/ja/admin.json';
import viAdmin from '../../../messages/vi/admin.json';
import type {
  FieldIssue,
  ImporterIssue,
  RetireBlock,
  VenueTransitionIssue,
} from '@/importer/errors';
import {
  formatFieldIssue,
  formatVenueTransitionIssue,
} from '@/lib/admin-content-errors';
import {
  formatCommitError,
  formatImporterIssue,
  formatRetireBlock,
} from '@/lib/admin-import-errors';
import type { CommitCsvImportError, PreviewCsvImportError } from '@/modules/admin';

const VIETNAMESE_DIACRITIC_RE =
  /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i;

const FORBIDDEN_ENGLISH_RE =
  /\b(Missing required|Expected \d+ columns|Import aborted|File is empty|Duplicate column|Unknown column|Invalid CSV|Too small|TRANSITION_BLOCKED|line \d|not valid UTF-8|exceeds \d+ MB|binary or control|has no header)\b/i;

type Translator = (key: string, values?: Record<string, string | number>) => string;

function getPath(obj: Record<string, unknown>, dotKey: string): string | undefined {
  let cur: unknown = obj;
  for (const part of dotKey.split('.')) {
    if (typeof cur !== 'object' || cur === null || !Object.hasOwn(cur, part)) {
      return undefined;
    }
    cur = (cur as Record<string, unknown>)[part];
  }
  return typeof cur === 'string' ? cur : undefined;
}

function makeTranslator(ns: Record<string, unknown>): Translator {
  return (key, values) => {
    const raw = getPath(ns, key);
    if (raw === undefined) {
      throw new Error(`Missing translation key: ${key}`);
    }
    if (!values) return raw;
    return raw.replace(/\{(\w+)\}/g, (_, name: string) =>
      Object.hasOwn(values, name) ? String(values[name]) : `{${name}}`,
    );
  };
}

function extractPlaceholders(template: string): string[] {
  const matches = template.match(/\{(\w+)\}/g) ?? [];
  return [...new Set(matches)].sort();
}

const ALL_FIELD_ISSUES: readonly FieldIssue[] = [
  { code: 'SLUG_FORMAT' },
  { code: 'NUL_CHAR' },
  { code: 'REQUIRED' },
  { code: 'INVALID_URL' },
  { code: 'INVALID_DATE' },
  { code: 'INVALID_OPTIONAL_DATE' },
  { code: 'INVALID_TIMEZONE' },
  { code: 'INVALID_BOOL' },
  { code: 'INVALID_NUMBER' },
  { code: 'NUMBER_OUT_OF_RANGE', min: -90, max: 90 },
  { code: 'INVALID_INTEGER' },
  { code: 'INTEGER_OUT_OF_RANGE', min: 1, max: 10000 },
  { code: 'INVALID_OPTIONAL_POSITIVE_INT', max: 2147483647 },
  { code: 'INVALID_TIME' },
  { code: 'EMPTY_LIST', allowed: 'dirt, turf, synthetic' },
  { code: 'INVALID_LIST_VALUE', value: 'mud', allowed: 'dirt, turf, synthetic' },
  { code: 'DUPLICATE_LIST_VALUE', value: 'turf' },
  { code: 'INVALID_OPTION', allowed: 'US, JP' },
  { code: 'OBSTACLE_SURFACE_MISMATCH' },
  { code: 'INVALID_HEX_COLOR' },
  { code: 'WINS_EXCEEDS_STARTS' },
  { code: 'RECORD_DATE_REQUIRED_WHEN_ACTIVE' },
  { code: 'INVALID_HORSE_SLUGS' },
  { code: 'EVENT_DATE_YEAR_MISMATCH' },
  { code: 'ANCHOR_RULE_MISMATCH' },
  { code: 'ANCHOR_SELF_REFERENCE', slug: 'tokyo-yushun' },
  { code: 'HORSE_SLUGS_NOT_FOUND', missing: 'ghost-horse' },
  { code: 'INVALID_VALUE', rawMessage: 'Too small: expected number to be >0' },
];

const FIELD_CODE_CHECK = {
  SLUG_FORMAT: true, NUL_CHAR: true, REQUIRED: true, INVALID_URL: true,
  INVALID_DATE: true, INVALID_OPTIONAL_DATE: true, INVALID_TIMEZONE: true,
  INVALID_BOOL: true, INVALID_NUMBER: true, NUMBER_OUT_OF_RANGE: true,
  INVALID_INTEGER: true, INTEGER_OUT_OF_RANGE: true,
  INVALID_OPTIONAL_POSITIVE_INT: true, INVALID_TIME: true, EMPTY_LIST: true,
  INVALID_LIST_VALUE: true, DUPLICATE_LIST_VALUE: true, INVALID_OPTION: true,
  OBSTACLE_SURFACE_MISMATCH: true, INVALID_HEX_COLOR: true,
  WINS_EXCEEDS_STARTS: true, RECORD_DATE_REQUIRED_WHEN_ACTIVE: true,
  INVALID_HORSE_SLUGS: true, EVENT_DATE_YEAR_MISMATCH: true,
  ANCHOR_RULE_MISMATCH: true, ANCHOR_SELF_REFERENCE: true,
  HORSE_SLUGS_NOT_FOUND: true, INVALID_VALUE: true,
} satisfies Record<FieldIssue['code'], true>;

const TRANSITION_ISSUES: readonly VenueTransitionIssue[] = [
  { code: 'VENUE_HAS_FUTURE_OPEN_DAYS', venueSlug: 'tokyo', targetStatus: 'closed', count: 2 },
  { code: 'VENUE_COUNTRY_HAS_PRICED_STANDS', venueSlug: 'tokyo', fromCountry: 'JP', toCountry: 'US', count: 4 },
  { code: 'VENUE_COUNTRY_HAS_EVENTS', venueSlug: 'tokyo', fromCountry: 'JP', toCountry: 'US', count: 2 },
  { code: 'VENUE_COUNTRY_HAS_RACES', venueSlug: 'tokyo', fromCountry: 'JP', toCountry: 'US', count: 3 },
];

const TRANSITION_CODE_CHECK = {
  VENUE_HAS_FUTURE_OPEN_DAYS: true,
  VENUE_COUNTRY_HAS_PRICED_STANDS: true,
  VENUE_COUNTRY_HAS_EVENTS: true,
  VENUE_COUNTRY_HAS_RACES: true,
} satisfies Record<VenueTransitionIssue['code'], true>;

const IMPORTER_ISSUES: readonly ImporterIssue[] = [
  { code: 'EMPTY_FILE' },
  { code: 'NO_DATA_ROWS', file: 'venues.csv' },
  { code: 'FILE_TOO_LARGE', maxMb: 5 },
  { code: 'INVALID_UTF8' },
  { code: 'BINARY_FILE' },
  { code: 'TOO_MANY_ROWS', maxRows: 5000 },
  { code: 'CSV_UNCLOSED_QUOTE', file: 'venues.csv', line: 3 },
  { code: 'CSV_SYNTAX', file: 'venues.csv', line: 4, detail: 'quote' },
  { code: 'CSV_LINE_COUNT_MISMATCH', file: 'venues.csv', scanned: 2, parsed: 3 },
  { code: 'HEADER_EMPTY', file: 'venues.csv', line: 1, colIndex: 2 },
  { code: 'HEADER_DUPLICATE', file: 'venues.csv', line: 1, column: 'slug' },
  { code: 'HEADER_MISSING', file: 'venues.csv', line: 1, column: 'name_en' },
  { code: 'HEADER_UNKNOWN', file: 'venues.csv', line: 1, column: 'extra_col' },
  { code: 'ROW_COLUMN_COUNT', file: 'venues.csv', line: 2, found: 3, expected: 5 },
  { code: 'FIELD_VALIDATION', file: 'venues.csv', line: 2, column: 'on_date', fieldIssue: { code: 'INVALID_DATE' }, snippet: '2029-99-99' },
  { code: 'SEASON_YEAR_MISMATCH', file: 'seasons/2029/jra-graded.csv', line: 2, onDate: '2027-05-30', season: 2029 },
  { code: 'DUPLICATE_KEY', file: 'venues.csv', line: 3, key: 'tokyo', firstLine: 2 },
  { code: 'VENUE_NOT_FOUND', file: 'seasons/2029/jra-graded.csv', line: 2, venueSlug: 'ghost' },
  { code: 'VENUE_INACTIVE', file: 'seasons/2029/jra-graded.csv', line: 2, venueSlug: 'old', status: 'closed' },
  { code: 'VENUE_DISCIPLINE_MISMATCH', file: 'seasons/2029/jra-graded.csv', line: 2, venueSlug: 'obihiro', actual: 'banei', expected: 'gallop' },
  { code: 'VENUE_COUNTRY_MISMATCH', file: 'venue-events.csv', line: 2, venueSlug: 'churchill', actual: 'US', expected: 'JP' },
  { code: 'HORSE_NOT_FOUND', file: 'horse-titles.csv', line: 2, horseSlug: 'ghost-horse' },
  { code: 'JOCKEY_NOT_FOUND', file: 'horse-jockeys.csv', line: 2, jockeySlug: 'ghost-jockey' },
  { code: 'RACE_SERIES_NOT_FOUND', file: 'race-series.csv', line: 2, slug: 'ghost-race' },
  { code: 'ANCHOR_SERIES_NOT_FOUND', file: 'race-series.csv', line: 2, anchorSlug: 'ghost-anchor' },
  { code: 'DUPLICATE_FEATURED_RANK', file: 'race-series.csv', line: 3, rank: 1, firstLine: 2 },
  { code: 'FEATURED_RANK_TAKEN', file: 'race-series.csv', line: 2, rank: 1, existingSlug: 'kentucky-derby' },
  { code: 'ANCHOR_TARGET_RETIRED', file: 'race-series.csv', slug: 'kentucky-derby' },
  { code: 'ANCHOR_CYCLE', file: 'race-series.csv', cycle: 'a -> b -> a' },
  { code: 'EVENT_RENAME_DETECTED', file: 'venue-events.csv', line: 2, venueSlug: 'tokyo', year: 1933, oldTitle: 'Old', newTitle: 'New' },
  { code: 'VENUE_HAS_FUTURE_OPEN_DAYS', file: 'venues.csv', line: 2, venueSlug: 'tokyo', targetStatus: 'closed', count: 2 },
  { code: 'VENUE_COUNTRY_HAS_PRICED_STANDS', file: 'venues.csv', line: 2, venueSlug: 'tokyo', fromCountry: 'JP', toCountry: 'US', count: 4 },
  { code: 'VENUE_COUNTRY_HAS_EVENTS', file: 'venues.csv', line: 2, venueSlug: 'tokyo', fromCountry: 'JP', toCountry: 'US', count: 2 },
  { code: 'VENUE_COUNTRY_HAS_RACES', file: 'venues.csv', line: 2, venueSlug: 'tokyo', fromCountry: 'JP', toCountry: 'US', count: 3 },
  { code: 'RACE_DAY_HAS_ORDERS', file: 'seasons/2027/jra-graded.csv', line: 12, raceSlug: 'tokyo-yushun', daySlug: 'tokyo-2027-05-30' },
  { code: 'RACE_DAY_OVER', file: 'seasons/2027/jra-graded.csv', line: 12, raceSlug: 'tokyo-yushun', daySlug: 'tokyo-2027-05-30' },
  { code: 'MISSING_ROWS_ABORTED', file: 'venues.csv' },
];

const IMPORTER_CODE_CHECK = {
  EMPTY_FILE: true, NO_DATA_ROWS: true, FILE_TOO_LARGE: true, INVALID_UTF8: true,
  BINARY_FILE: true, TOO_MANY_ROWS: true, CSV_UNCLOSED_QUOTE: true, CSV_SYNTAX: true,
  CSV_LINE_COUNT_MISMATCH: true, HEADER_EMPTY: true, HEADER_DUPLICATE: true,
  HEADER_MISSING: true, HEADER_UNKNOWN: true, ROW_COLUMN_COUNT: true,
  FIELD_VALIDATION: true, SEASON_YEAR_MISMATCH: true, DUPLICATE_KEY: true,
  VENUE_NOT_FOUND: true, VENUE_INACTIVE: true, VENUE_DISCIPLINE_MISMATCH: true,
  VENUE_COUNTRY_MISMATCH: true, HORSE_NOT_FOUND: true, JOCKEY_NOT_FOUND: true,
  RACE_SERIES_NOT_FOUND: true, ANCHOR_SERIES_NOT_FOUND: true,
  DUPLICATE_FEATURED_RANK: true, FEATURED_RANK_TAKEN: true,
  ANCHOR_TARGET_RETIRED: true, ANCHOR_CYCLE: true, EVENT_RENAME_DETECTED: true,
  VENUE_HAS_FUTURE_OPEN_DAYS: true, VENUE_COUNTRY_HAS_PRICED_STANDS: true,
  VENUE_COUNTRY_HAS_EVENTS: true, VENUE_COUNTRY_HAS_RACES: true,
  RACE_DAY_HAS_ORDERS: true, RACE_DAY_OVER: true, MISSING_ROWS_ABORTED: true,
} satisfies Record<ImporterIssue['code'], true>;

const RETIRE_BLOCKS: readonly RetireBlock[] = [
  { code: 'RETIRE_MAX_EXCEEDED', file: 'horses.csv', key: '11/20', table: 'horses', referencedBy: [], retireCount: 11, existingCount: 20, maxRetire: 5 },
  { code: 'RETIRE_SAFETY_THRESHOLD', file: 'horses.csv', key: '12/20', table: 'horses', referencedBy: [], retireCount: 12, existingCount: 20, percent: '60.0' },
  { code: 'RETIRE_ADMIN_PROTECTED', file: 'horses.csv', key: 'hero', table: 'horses', referencedBy: ['admin'] },
  { code: 'RETIRE_RACE_DAY_OVER', file: 'seasons/2027/jra-graded.csv', key: 'tokyo-yushun', table: 'races', referencedBy: [], raceDaySlug: 'tokyo-2027-05-30' },
  { code: 'RETIRE_MAIN_RACE_REFERENCED', file: 'seasons/2027/jra-graded.csv', key: 'race-main', table: 'races', referencedBy: ['orders'], raceDaySlug: 'tokyo-2027-05-30' },
  { code: 'RETIRE_REFERENCED', file: 'venues.csv', key: 'nakayama', table: 'venues', referencedBy: ['races'] },
];

const RETIRE_CODE_CHECK = {
  RETIRE_MAX_EXCEEDED: true,
  RETIRE_SAFETY_THRESHOLD: true,
  RETIRE_ADMIN_PROTECTED: true,
  RETIRE_RACE_DAY_OVER: true,
  RETIRE_MAIN_RACE_REFERENCED: true,
  RETIRE_REFERENCED: true,
} satisfies Record<RetireBlock['code'], true>;

const PREVIEW_ERROR_CODES = {
  UNAUTHENTICATED: true,
  FORBIDDEN: true,
  DEMO_READ_ONLY: true,
  INVALID_DATASET: true,
  INVALID_SEASON: true,
} satisfies Record<PreviewCsvImportError, true>;

const COMMIT_ERRORS: readonly CommitCsvImportError[] = [
  'UNAUTHENTICATED', 'FORBIDDEN', 'PREVIEW_NOT_FOUND', 'EXPIRED', 'ALREADY_USED',
  'HASH_MISMATCH', 'DATA_CHANGED_SINCE_PREVIEW', 'MISSING_ROWS',
  { code: 'RETIRE_CONFIRM_MISMATCH', expectedCount: 3 },
  { code: 'RETIRE_BLOCKED', blocked: [RETIRE_BLOCKS[2]!] },
  { code: 'ADMIN_CONFLICT', conflicts: [{ file: 'venues.csv', key: 'tokyo', table: 'venues' }] },
  { code: 'IMPORT_FAILED', issues: [{ code: 'ROW_COLUMN_COUNT', file: 'venues.csv', line: 2, found: 3, expected: 5 }] },
];

const LOCALES = {
  en: enAdmin.admin,
  ja: jaAdmin.admin,
  vi: viAdmin.admin,
} as const;

function assertNoLeak(locale: 'en' | 'ja' | 'vi', text: string, label: string): void {
  expect(text.trim().length, `${label} (${locale}) non-empty`).toBeGreaterThan(0);
  if (locale === 'en' || locale === 'ja') {
    expect(text, `${label} (${locale}) has Vietnamese diacritics`).not.toMatch(VIETNAMESE_DIACRITIC_RE);
  }
  if (locale === 'vi' || locale === 'ja') {
    expect(text, `${label} (${locale}) leaks English prose`).not.toMatch(FORBIDDEN_ENGLISH_RE);
  }
}

describe('structured admin error i18n coverage', () => {
  it('defines matching placeholders across en/ja/vi for all error maps', () => {
    expect(Object.keys(FIELD_CODE_CHECK).length).toBe(ALL_FIELD_ISSUES.length);
    expect(Object.keys(TRANSITION_CODE_CHECK).length).toBe(TRANSITION_ISSUES.length);
    expect(Object.keys(IMPORTER_CODE_CHECK).length).toBe(IMPORTER_ISSUES.length);
    expect(Object.keys(RETIRE_CODE_CHECK).length).toBe(RETIRE_BLOCKS.length);
    expect(Object.keys(PREVIEW_ERROR_CODES).length).toBe(5);

    const groups: Array<[string, Record<string, unknown>, Record<string, unknown>, Record<string, unknown>]> = [
      ['content.validation', LOCALES.en.content.validation, LOCALES.ja.content.validation, LOCALES.vi.content.validation],
      ['content.transitions', LOCALES.en.content.transitions, LOCALES.ja.content.transitions, LOCALES.vi.content.transitions],
      ['import.issues', LOCALES.en.import.issues, LOCALES.ja.import.issues, LOCALES.vi.import.issues],
      ['import.retireBlocks', LOCALES.en.import.retireBlocks, LOCALES.ja.import.retireBlocks, LOCALES.vi.import.retireBlocks],
    ];
    for (const [name, en, ja, vi] of groups) {
      expect(Object.keys(ja).sort(), `${name} ja keys`).toEqual(Object.keys(en).sort());
      expect(Object.keys(vi).sort(), `${name} vi keys`).toEqual(Object.keys(en).sort());
      for (const key of Object.keys(en)) {
        const enPh = extractPlaceholders(String(en[key]));
        expect(extractPlaceholders(String(ja[key])), `${name}.${key} ja placeholders`).toEqual(enPh);
        expect(extractPlaceholders(String(vi[key])), `${name}.${key} vi placeholders`).toEqual(enPh);
      }
    }
  });

  it('formats every FieldIssue and VenueTransitionIssue with no wrong-language leak or line 1', () => {
    for (const locale of ['en', 'ja', 'vi'] as const) {
      const tContent = makeTranslator(LOCALES[locale].content);
      for (const issue of ALL_FIELD_ISSUES) {
        assertNoLeak(locale, formatFieldIssue(issue, tContent), `FieldIssue.${issue.code}`);
      }
      for (const issue of TRANSITION_ISSUES) {
        const text = formatVenueTransitionIssue(issue, tContent);
        assertNoLeak(locale, text, `TransitionIssue.${issue.code}`);
        expect(text).not.toMatch(/dòng 1|line 1|venues\.csv|1行目/i);
      }
    }
  });

  it('formats every ImporterIssue, RetireBlock, and CommitCsvImportError with no wrong-language leak', () => {
    for (const locale of ['en', 'ja', 'vi'] as const) {
      const tImport = makeTranslator(LOCALES[locale].import);
      const tContent = makeTranslator(LOCALES[locale].content);
      const tShared = makeTranslator(LOCALES[locale].shared);
      for (const issue of IMPORTER_ISSUES) {
        const formatted = formatImporterIssue(issue, tImport, tContent);
        assertNoLeak(locale, formatted.message, `ImporterIssue.${issue.code}.message`);
        assertNoLeak(locale, formatted.fixHint, `ImporterIssue.${issue.code}.fixHint`);
      }
      for (const block of RETIRE_BLOCKS) {
        assertNoLeak(locale, formatRetireBlock(block, tImport), `RetireBlock.${block.code}`);
      }
      for (const err of COMMIT_ERRORS) {
        const formatted = formatCommitError(err, tShared, tImport, tContent);
        assertNoLeak(locale, formatted.message, `CommitError`);
      }
    }
  });
});
