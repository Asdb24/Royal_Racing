import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  formatFieldIssue,
  formatVenueTransitionIssue,
  translateCountry,
  translateOptionList,
  translateOptionToken,
  type AdminTranslator,
} from './admin-content-errors';
import {
  formatEventLatestValues,
  formatHorseLatestValues,
  formatJockeyLatestValues,
  formatVenueLatestValues,
} from './admin-content-stale';
import {
  parsePositivePgInt4,
  type AdminHorseRow,
  type AdminJockeyRow,
  type AdminVenueEventRow,
  type AdminVenueRow,
} from '@/modules/admin';

type Locale = 'en' | 'ja' | 'vi';

function makeTranslator(locale: Locale): AdminTranslator {
  const file = path.resolve(process.cwd(), 'messages', locale, 'admin.json');
  const json = JSON.parse(readFileSync(file, 'utf8')) as {
    admin: { content: Record<string, unknown> };
  };
  const root = json.admin.content;
  return (key: string, values?: Record<string, string | number>): string => {
    const parts = key.split('.');
    let cur: unknown = root;
    for (const part of parts) {
      if (typeof cur !== 'object' || cur === null || !(part in cur)) {
        throw new Error(`Missing message key ${locale}:admin.content.${key}`);
      }
      cur = (cur as Record<string, unknown>)[part];
    }
    if (typeof cur !== 'string') {
      throw new Error(`Non-string message key ${locale}:admin.content.${key}`);
    }
    if (!values) return cur;
    return cur.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? `{${name}}`));
  };
}

const SAMPLE_HORSE: AdminHorseRow = {
  id: 1,
  slug: 'deep-impact',
  name: 'Deep Impact',
  nameJa: 'ディープインパクト',
  country: 'JP',
  foaledYear: 2002,
  sex: 'horse',
  starts: 14,
  wins: 12,
  recordAsOf: null,
  active: false,
  legend: true,
  silkPattern: 'diamond',
  silkColorA: '#1122aa',
  silkColorB: '#ffffff',
  sourceUrl: 'https://japanracing.jp/h',
  version: 3,
  editedByAdminAt: null,
};

const SAMPLE_JOCKEY: AdminJockeyRow = {
  id: 2,
  slug: 'yutaka-take',
  name: 'Yutaka Take',
  nameJa: null,
  country: 'US',
  noteEn: 'English note',
  noteJa: '日本語メモ',
  noteVi: 'Ghi chu',
  sourceUrl: 'https://japanracing.jp/j',
  version: 4,
  editedByAdminAt: null,
};

const SAMPLE_VENUE: AdminVenueRow = {
  id: 3,
  slug: 'tokyo',
  nameEn: 'Tokyo Racecourse',
  nameJa: '東京競馬場',
  country: 'JP',
  region: 'Tokyo',
  timezone: 'Asia/Tokyo',
  lat: 35.66,
  lng: 139.48,
  surface: ['turf', 'dirt'],
  direction: 'left',
  disciplines: ['gallop'],
  organiser: 'JRA',
  status: 'active',
  circumferenceM: null,
  sourceUrl: 'https://japanracing.jp/tokyo',
  version: 2,
  editedByAdminAt: null,
};

const SAMPLE_EVENT: AdminVenueEventRow = {
  id: 4,
  venueId: 3,
  venueSlug: 'tokyo',
  year: 1933,
  onDate: null,
  kind: 'founding',
  titleEn: 'Opening',
  titleJa: '開場',
  titleVi: 'Khai trương',
  summaryEn: 'Summary EN',
  summaryJa: '要約JA',
  summaryVi: 'Tom tat VI',
  bodyEn: 'Body EN',
  bodyJa: '本文JA',
  bodyVi: 'Noi dung VI',
  featured: true,
  horseSlugs: [],
  sourceUrl: 'https://japanracing.jp/ev',
  version: 5,
  editedByAdminAt: null,
};

describe('admin content stale value formatters', () => {
  for (const locale of ['en', 'ja', 'vi'] as const) {
    it(`formats all editable horse fields without version in ${locale}`, () => {
      const t = makeTranslator(locale);
      const entries = formatHorseLatestValues(SAMPLE_HORSE, t);
      const labels = entries.map((e) => e.label);
      expect(labels).not.toContain(locale === 'en' ? 'Version' : locale === 'ja' ? '版' : 'Phiên bản');
      expect(entries).toHaveLength(14);
      expect(entries.find((e) => e.label === t('fields.country'))?.value).toBe(t('options.country.JP'));
      expect(entries.find((e) => e.label === t('fields.sex'))?.value).toBe(t('options.sex.horse'));
      expect(entries.find((e) => e.label === t('fields.silk_pattern'))?.value).toBe(t('options.silk.diamond'));
      expect(entries.find((e) => e.label === t('fields.active'))?.value).toBe(t('options.bool.no'));
      expect(entries.find((e) => e.label === t('fields.legend'))?.value).toBe(t('options.bool.yes'));
      expect(entries.find((e) => e.label === t('fields.record_as_of'))?.value).toBe('-');
    });

    it(`formats all editable jockey fields without version in ${locale}`, () => {
      const t = makeTranslator(locale);
      const entries = formatJockeyLatestValues(SAMPLE_JOCKEY, t);
      expect(entries.map((e) => e.label)).not.toContain(locale === 'en' ? 'Version' : locale === 'ja' ? '版' : 'Phiên bản');
      expect(entries).toHaveLength(7);
      expect(entries.find((e) => e.label === t('fields.name_ja'))?.value).toBe('-');
      expect(entries.find((e) => e.label === t('fields.country'))?.value).toBe(t('options.country.US'));
      expect(entries.find((e) => e.label === t('fields.note_ja'))?.value).toBe('日本語メモ');
      expect(entries.find((e) => e.label === t('fields.note_vi'))?.value).toBe('Ghi chu');
    });

    it(`formats all editable venue fields without version in ${locale}`, () => {
      const t = makeTranslator(locale);
      const entries = formatVenueLatestValues(SAMPLE_VENUE, t);
      expect(entries.map((e) => e.label)).not.toContain(locale === 'en' ? 'Version' : locale === 'ja' ? '版' : 'Phiên bản');
      expect(entries).toHaveLength(14);
      expect(entries.find((e) => e.label === t('fields.surface'))?.value).toBe(
        `${t('options.surface.turf')}, ${t('options.surface.dirt')}`,
      );
      expect(entries.find((e) => e.label === t('fields.direction'))?.value).toBe(t('options.direction.left'));
      expect(entries.find((e) => e.label === t('fields.discipline'))?.value).toBe(t('options.discipline.gallop'));
      expect(entries.find((e) => e.label === t('fields.organiser'))?.value).toBe(t('options.organiser.JRA'));
      expect(entries.find((e) => e.label === t('fields.status'))?.value).toBe(t('options.venueStatus.active'));
      expect(entries.find((e) => e.label === t('fields.circumference_m'))?.value).toBe('-');
    });

    it(`formats all editable event fields without version in ${locale}`, () => {
      const t = makeTranslator(locale);
      const entries = formatEventLatestValues(SAMPLE_EVENT, t);
      expect(entries.map((e) => e.label)).not.toContain(locale === 'en' ? 'Version' : locale === 'ja' ? '版' : 'Phiên bản');
      expect(entries).toHaveLength(15);
      expect(entries.find((e) => e.label === t('fields.on_date'))?.value).toBe('-');
      expect(entries.find((e) => e.label === t('fields.kind'))?.value).toBe(t('options.eventKind.founding'));
      expect(entries.find((e) => e.label === t('fields.featured'))?.value).toBe(t('options.bool.yes'));
      expect(entries.find((e) => e.label === t('fields.horse_slugs'))?.value).toBe('-');
      expect(entries.find((e) => e.label === t('fields.body_vi'))?.value).toBe('Noi dung VI');
    });
  }
});

describe('admin content error token translation', () => {
  it('translates option tokens and lists without leaking raw English tokens in ja/vi', () => {
    for (const locale of ['ja', 'vi'] as const) {
      const t = makeTranslator(locale);
      expect(translateCountry('JP', t)).toBe(t('options.country.JP'));
      expect(translateCountry('US', t)).toBe(t('options.country.US'));
      expect(translateOptionToken('turf', t)).toBe(t('options.surface.turf'));
      expect(translateOptionToken('true', t)).toBe(t('options.bool.yes'));
      expect(translateOptionToken('false', t)).toBe(t('options.bool.no'));
      expect(translateOptionList('JRA, NAR, US', t)).toContain(t('options.organiser.US'));
      expect(translateOptionList('JP, US', t)).toContain(t('options.country.US'));

      const emptyListMsg = formatFieldIssue({ code: 'EMPTY_LIST', allowed: 'dirt; turf; synthetic' }, t);
      expect(emptyListMsg).not.toMatch(/\bdirt\b|\bturf\b|\bsynthetic\b/);

      const invalidListMsg = formatFieldIssue(
        { code: 'INVALID_LIST_VALUE', value: 'jump', allowed: 'dirt, turf' },
        t,
      );
      expect(invalidListMsg).not.toMatch(/\bjump\b|\bdirt\b|\bturf\b/);

      const dupMsg = formatFieldIssue({ code: 'DUPLICATE_LIST_VALUE', value: 'gallop' }, t);
      expect(dupMsg).not.toMatch(/\bgallop\b/);

      const optMsg = formatFieldIssue({ code: 'INVALID_OPTION', allowed: 'horse, mare, gelding' }, t);
      expect(optMsg).not.toMatch(/\bhorse\b|\bmare\b|\bgelding\b/);

      const transMsg = formatVenueTransitionIssue(
        { code: 'VENUE_COUNTRY_HAS_PRICED_STANDS', venueSlug: 'tokyo', fromCountry: 'JP', toCountry: 'US', count: 2 },
        t,
      );
      expect(transMsg).toContain(t('options.country.JP'));
      expect(transMsg).toContain(t('options.country.US'));
      expect(transMsg).not.toMatch(/\bJP\b|\bUS\b/);
    }
  });
});

describe('parsePositivePgInt4', () => {
  it('accepts valid positive int4 strings and rejects out-of-range or invalid strings', () => {
    expect(parsePositivePgInt4('1')).toBe(1);
    expect(parsePositivePgInt4('2147483647')).toBe(2_147_483_647);
    expect(parsePositivePgInt4(' 42 ')).toBe(42);
    expect(parsePositivePgInt4('0')).toBeNull();
    expect(parsePositivePgInt4('-1')).toBeNull();
    expect(parsePositivePgInt4('1.5')).toBeNull();
    expect(parsePositivePgInt4('2147483648')).toBeNull();
    expect(parsePositivePgInt4('99999999999999999999')).toBeNull();
    expect(parsePositivePgInt4('1abc')).toBeNull();
    expect(parsePositivePgInt4('')).toBeNull();
  });
});
