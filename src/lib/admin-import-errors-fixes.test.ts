import { describe, expect, it } from 'vitest';
import enAdmin from '../../messages/en/admin.json';
import jaAdmin from '../../messages/ja/admin.json';
import viAdmin from '../../messages/vi/admin.json';
import type { ImporterIssue, RetireBlock } from '@/modules/admin';
import {
  formatCommitError,
  formatImporterIssue,
  formatRetireBlock,
} from './admin-import-errors';

type Translator = (key: string, values?: Record<string, string | number>) => string;

const VIETNAMESE_DIACRITIC_RE =
  /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i;

const FORBIDDEN_ENGLISH_RE =
  /\b(Missing required|Expected \d+ columns|Import aborted|line \d|not valid UTF-8|exceeds \d+ MB)\b/i;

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
    if (raw === undefined) throw new Error(`Missing translation key: ${key}`);
    if (!values) return raw;
    return raw.replace(/\{(\w+)\}/g, (_, name: string) =>
      Object.hasOwn(values, name) ? String(values[name]) : `{${name}}`,
    );
  };
}

const LOCALES = {
  en: enAdmin.admin,
  ja: jaAdmin.admin,
  vi: viAdmin.admin,
} as const;

function assertCleanLocale(locale: 'en' | 'ja' | 'vi', text: string, label: string): void {
  expect(text.trim().length, `${label} (${locale})`).toBeGreaterThan(0);
  if (locale === 'en' || locale === 'ja') {
    expect(text, `${label} (${locale}) vi leak`).not.toMatch(VIETNAMESE_DIACRITIC_RE);
  }
  if (locale === 'ja' || locale === 'vi') {
    expect(text, `${label} (${locale}) en leak`).not.toMatch(FORBIDDEN_ENGLISH_RE);
  }
}

const DISC_COUNTRY_ISSUES: readonly ImporterIssue[] = [
  { code: 'VENUE_DISCIPLINE_MISMATCH', file: 'seasons/2029/jra-graded.csv', line: 2, venueSlug: 'obihiro', actual: 'banei; harness', expected: 'gallop' },
  { code: 'VENUE_COUNTRY_MISMATCH', file: 'venue-events.csv', line: 3, venueSlug: 'churchill', actual: 'US', expected: 'JP' },
  { code: 'VENUE_COUNTRY_HAS_PRICED_STANDS', file: 'venues.csv', line: 4, venueSlug: 'tokyo', fromCountry: 'JP', toCountry: 'US', count: 5 },
];

const RETIRE_SAMPLE_BLOCKS: readonly RetireBlock[] = [
  { code: 'RETIRE_REFERENCED', file: 'venues.csv', key: 'nakayama', table: 'public.venues', referencedBy: ['public.tickets', 'rr_ext_test.tickets', 'race-series.csv', 'admin'] },
  { code: 'RETIRE_MAIN_RACE_REFERENCED', file: 'seasons/2027/jra-graded.csv', key: 'tokyo-yushun', table: 'races', referencedBy: ['orders', 'custom_ext.holds'], raceDaySlug: 'tokyo-2027-05-30' },
];

it('translates disciplines (single and lists) and countries across en/ja/vi', () => {
  for (const locale of ['en', 'ja', 'vi'] as const) {
    const tImport = makeTranslator(LOCALES[locale].import);
    const tContent = makeTranslator(LOCALES[locale].content);
    const dOpts = LOCALES[locale].content.options.discipline;
    const cOpts = LOCALES[locale].content.options.country;

    const discMsg = formatImporterIssue(DISC_COUNTRY_ISSUES[0]!, tImport, tContent).message;
    assertCleanLocale(locale, discMsg, 'VENUE_DISCIPLINE_MISMATCH');
    expect(discMsg).toContain(dOpts.banei);
    expect(discMsg).toContain(dOpts.harness);
    expect(discMsg).toContain(dOpts.gallop);

    const countryMsg = formatImporterIssue(DISC_COUNTRY_ISSUES[1]!, tImport, tContent).message;
    assertCleanLocale(locale, countryMsg, 'VENUE_COUNTRY_MISMATCH');
    expect(countryMsg).toContain(cOpts.US);
    expect(countryMsg).toContain(cOpts.JP);

    const standsMsg = formatImporterIssue(DISC_COUNTRY_ISSUES[2]!, tImport, tContent).message;
    assertCleanLocale(locale, standsMsg, 'VENUE_COUNTRY_HAS_PRICED_STANDS');
    expect(standsMsg).toContain(cOpts.JP);
    expect(standsMsg).toContain(cOpts.US);
  }
});

it('passes through unknown discipline and country tokens without throwing', () => {
  const tImport = makeTranslator(LOCALES.en.import);
  const tContent = makeTranslator(LOCALES.en.content);
  const discMsg = formatImporterIssue(
    { code: 'VENUE_DISCIPLINE_MISMATCH', file: 'a.csv', line: 2, venueSlug: 'x', actual: 'trotting, gallop', expected: 'endurance' },
    tImport,
    tContent,
  ).message;
  expect(discMsg).toContain('trotting');
  expect(discMsg).toContain(LOCALES.en.content.options.discipline.gallop);
  expect(discMsg).toContain('endurance');

  const countryMsg = formatImporterIssue(
    { code: 'VENUE_COUNTRY_MISMATCH', file: 'a.csv', line: 2, venueSlug: 'x', actual: 'GB', expected: 'FR' },
    tImport,
    tContent,
  ).message;
  expect(countryMsg).toContain('GB');
  expect(countryMsg).toContain('FR');
});

describe('formatRetireBlock and formatCommitError (UX-5)', () => {
  it('translates known and public.-prefixed tables while preserving custom schema names', () => {
    for (const locale of ['en', 'ja', 'vi'] as const) {
      const tImport = makeTranslator(LOCALES[locale].import);
      const tables = LOCALES[locale].import.tables;

      const refMsg = formatRetireBlock(RETIRE_SAMPLE_BLOCKS[0]!, tImport);
      assertCleanLocale(locale, refMsg, 'RETIRE_REFERENCED');
      expect(refMsg).toContain(tables.venues);
      expect(refMsg).toContain(tables.tickets);
      expect(refMsg).toContain('rr_ext_test.tickets');
      expect(refMsg).toContain(tables.race_series_csv);
      expect(refMsg).toContain(tables.admin);

      const mainMsg = formatRetireBlock(RETIRE_SAMPLE_BLOCKS[1]!, tImport);
      assertCleanLocale(locale, mainMsg, 'RETIRE_MAIN_RACE_REFERENCED');
      expect(mainMsg).toContain(tables.orders);
      expect(mainMsg).toContain('custom_ext.holds');
    }
  });

  it('includes truncated details (max 3) for RETIRE_BLOCKED and ADMIN_CONFLICT and fix hint for IMPORT_FAILED', () => {
    const blocked: RetireBlock[] = [1, 2, 3, 4, 5].map((n) => ({
      code: 'RETIRE_ADMIN_PROTECTED', file: 'venues.csv', key: `venue-${n}`, table: 'venues', referencedBy: ['admin'],
    }));
    const conflicts = [1, 2, 3, 4].map((n) => ({
      file: 'venues.csv', line: n + 1, key: `conflict-${n}`, table: 'venues',
    }));
    const issues: ImporterIssue[] = [
      { code: 'HEADER_MISSING', file: 'venues.csv', line: 1, column: 'name_en' },
      { code: 'HEADER_UNKNOWN', file: 'venues.csv', line: 1, column: 'extra' },
    ];

    for (const locale of ['en', 'ja', 'vi'] as const) {
      const tShared = makeTranslator(LOCALES[locale].shared);
      const tImport = makeTranslator(LOCALES[locale].import);
      const tContent = makeTranslator(LOCALES[locale].content);

      const retireErr = formatCommitError({ code: 'RETIRE_BLOCKED', blocked }, tShared, tImport, tContent);
      assertCleanLocale(locale, retireErr.message, 'RETIRE_BLOCKED');
      expect(retireErr.message).toContain('venue-1');
      expect(retireErr.message).toContain('venue-3');
      expect(retireErr.message).not.toContain('venue-4');
      expect(retireErr.message).toContain(tImport('moreDetails', { count: 2 }));

      const conflictErr = formatCommitError({ code: 'ADMIN_CONFLICT', conflicts }, tShared, tImport, tContent);
      assertCleanLocale(locale, conflictErr.message, 'ADMIN_CONFLICT');
      expect(conflictErr.message).toContain('conflict-1');
      expect(conflictErr.message).toContain('conflict-3');
      expect(conflictErr.message).not.toContain('conflict-4');
      expect(conflictErr.message).toContain(tImport('errorLine', { line: 2 }));
      expect(conflictErr.message).toContain(tImport('moreDetails', { count: 1 }));

      const failedErr = formatCommitError({ code: 'IMPORT_FAILED', issues }, tShared, tImport, tContent);
      assertCleanLocale(locale, failedErr.message, 'IMPORT_FAILED');
      expect(failedErr.message).toContain(tImport('errorLine', { line: 1 }));
      expect(failedErr.message).toContain(tImport('errorColumn', { column: 'name_en' }));
      expect(failedErr.message).toContain(tImport('errorFixLabel'));
      expect(failedErr.message).toContain(tImport('fixHints.HEADER_ERROR'));
      expect(failedErr.message).toContain(tImport('moreDetails', { count: 1 }));

      const emptyFailed = formatCommitError({ code: 'IMPORT_FAILED', issues: [] }, tShared, tImport, tContent);
      expect(emptyFailed.message).toBe(LOCALES[locale].shared.genericError);
    }
  });
});
