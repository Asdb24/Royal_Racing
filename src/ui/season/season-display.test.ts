import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { createTestDb } from '@/db/testing';
import { importAll } from '@/importer/plan';
import { listVenues } from '@/modules/catalog';
import { listRaces } from '@/modules/race-days';
import { queryBiggestRaceDays } from '@/lib/season-data';
import { classifyLocalGrade, resolveSecondaryJaName } from './season-display';
import { LocalGradeBadge } from './local-grade-badge';
import { SeasonActiveSummary, SeasonFilters, SeasonHighlights, SeasonMap, SeasonRaceList } from './index';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [k: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
  useRouter: () => ({ push: vi.fn() }),
}));

const DATA_DIR = path.resolve(import.meta.dirname, '../../../data');

function loadMessagesFor(locale: 'en' | 'ja' | 'vi') {
  return {
    ...JSON.parse(readFileSync(path.resolve(process.cwd(), `messages/${locale}/common.json`), 'utf8')),
    ...JSON.parse(readFileSync(path.resolve(process.cwd(), `messages/${locale}/season.json`), 'utf8')),
  };
}

const MESSAGES = {
  en: loadMessagesFor('en'),
  ja: loadMessagesFor('ja'),
  vi: loadMessagesFor('vi'),
};

function renderLocale(locale: 'en' | 'ja' | 'vi', content: ReactNode): string {
  const IntlProvider = NextIntlClientProvider as ComponentType<
    Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'>
  >;
  return renderToStaticMarkup(
    createElement(
      IntlProvider,
      {
        locale,
        messages: MESSAGES[locale],
        timeZone: locale === 'ja' ? 'Asia/Tokyo' : 'America/New_York',
      },
      content,
    ),
  );
}

let db: Db;
beforeAll(async () => {
  db = await createTestDb();
  expect((await importAll(db, DATA_DIR, { write: true })).ok).toBe(true);
}, 30_000);

describe('season-display helpers', () => {
  it('shows Japanese secondary names only for JP entries on EN/VI and always for JA', () => {
    expect(resolveSecondaryJaName('東京競馬場', 'JP', 'en')).toBe('東京競馬場');
    expect(resolveSecondaryJaName('東京競馬場', 'JP', 'vi')).toBe('東京競馬場');
    expect(resolveSecondaryJaName('東京競馬場', 'JP', 'ja')).toBe('東京競馬場');
    expect(resolveSecondaryJaName('サンタアニタパーク競馬場', 'US', 'en')).toBeNull();
    expect(resolveSecondaryJaName('サンタアニタパーク競馬場', 'US', 'vi')).toBeNull();
    expect(resolveSecondaryJaName('サンタアニタパーク競馬場', 'US', 'ja')).toBe('サンタアニタパーク競馬場');
    expect(resolveSecondaryJaName('', 'JP', 'en')).toBeNull();
    expect(resolveSecondaryJaName(null, 'JP', 'en')).toBeNull();
  });

  it('classifies all 17 wave-2 local grades plus unknown fallback', () => {
    const cases: Array<[string, string]> = [
      ['BG1', 'bg'], ['BG2', 'bg'], ['BG3', 'bg'],
      ['H1', 'h'], ['H2', 'h'], ['H3', 'h'],
      ['M1', 'm'], ['M2', 'm'], ['M3', 'm'],
      ['SI', 's'], ['SII', 's'], ['SIII', 's'],
      ['SPI', 'sp'], ['SPII', 'sp'],
      ['重賞', 'jusho'], ['重賞I', 'jusho'], ['重賞II', 'jusho'],
      ['XYZ', 'other'],
    ];
    for (const [grade, expected] of cases) {
      expect(classifyLocalGrade(grade), grade).toBe(expected);
    }
  });
});

describe('LocalGradeBadge', () => {
  it('renders focusable/clickable popover button for local grades with glossary link', () => {
    const html = renderLocale(
      'en',
      createElement(LocalGradeBadge, {
        grade: null,
        localGrade: 'BG1',
        namespace: 'season',
      }),
    );
    expect(html).toContain('<button');
    expect(html).toMatch(/popoverTarget=/i);
    expect(html).toContain('popover="auto"');
    expect(html).toContain('BG1');
    expect(html).toContain('href="/glossary#graded"');
    expect(html).not.toMatch(/season\.localGrades/);
  });

  it('delegates international grades directly to GradeTag without popover button', () => {
    const html = renderLocale(
      'en',
      createElement(LocalGradeBadge, {
        grade: 'G1',
        localGrade: null,
        namespace: 'season',
      }),
    );
    expect(html).toContain('G1');
    expect(html).not.toContain('<button');
  });
});

describe('Wave-2 season UI fixes (JA regions, US no-JA, no stray middot, past prices)', () => {
  it('renders Japanese region names (北海道) instead of Latin Hokkaido across filters, chip, map, and list', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    const [allVenues, baneiRes] = await Promise.all([
      listVenues(db),
      listRaces(db, { discipline: 'banei', page: 1 }, { now }),
    ]);
    const venuesBySlug = Object.fromEntries(allVenues.map((v) => [v.slug, v]));
    const obihiro = allVenues.find((v) => v.slug === 'obihiro')!;
    const regions = [{ country: 'JP' as const, region: 'Hokkaido' }];

    const html = renderLocale(
      'ja',
      createElement(
        'div',
        null,
        createElement(SeasonFilters, {
          params: { season: 2027, country: 'JP', region: 'Hokkaido', page: 1 },
          activeSeason: 2027,
          regions,
        }),
        createElement(SeasonActiveSummary, {
          params: { season: 2027, country: 'JP', region: 'Hokkaido', page: 1 },
          activeSeason: 2027,
          total: baneiRes.total,
          rangeStart: 1,
          rangeEnd: 1,
        }),
        createElement(SeasonMap, {
          venues: [{
            slug: obihiro.slug,
            nameEn: obihiro.nameEn,
            nameJa: obihiro.nameJa,
            country: obihiro.country,
            region: obihiro.region,
            lat: obihiro.lat,
            lng: obihiro.lng,
            raceCount: 27,
          }],
          params: { season: 2027, country: 'JP', region: 'Hokkaido', page: 1 },
        }),
        createElement(SeasonRaceList, {
          items: baneiRes.items.slice(0, 1),
          venuesBySlug,
          params: { season: 2027, discipline: 'banei', page: 1 },
        }),
      ),
    );
    expect(html).toContain('北海道');
    expect(html).not.toMatch(/>Hokkaido</);
    expect(html).not.toContain('地域: Hokkaido');
    expect(html).not.toContain('地域：Hokkaido');
  });
});

describe('Wave-2 US names and past prices', () => {
  it('omits Japanese secondary names on US venues in EN/VI and removes stray middot before region', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    const [allVenues, usRes] = await Promise.all([
      listVenues(db),
      listRaces(db, { country: 'US', q: 'Santa Anita', page: 1 }, { now }),
    ]);
    expect(usRes.items.length).toBeGreaterThan(0);
    const venuesBySlug = Object.fromEntries(allVenues.map((v) => [v.slug, v]));

    for (const locale of ['en', 'vi'] as const) {
      const html = renderLocale(
        locale,
        createElement(SeasonRaceList, {
          items: usRes.items.slice(0, 2),
          venuesBySlug,
          params: { season: 2027, country: 'US', page: 1 },
        }),
      );
      expect(html, `${locale} must not leak Santa Anita JA name`).not.toContain('サンタアニタパーク競馬場');
      expect(html, `${locale} must not render stray middot before region`).not.toContain('· <span');
    }
  });

  it('hides From price and shows Finished status for past race days in SeasonRaceList and SeasonHighlights', async () => {
    const [allVenues, races, biggest] = await Promise.all([
      listVenues(db),
      listRaces(db, { page: 1 }, { now: new Date('2027-01-01T00:00:00Z') }),
      queryBiggestRaceDays(db, 2027, { now: new Date('2027-01-01T00:00:00Z'), limit: 5 }),
    ]);
    const venuesBySlug = Object.fromEntries(allVenues.map((v) => [v.slug, v]));
    const first = races.items[0]!;
    const futureNow = new Date('2028-02-01T00:00:00Z');

    const listHtml = renderLocale(
      'en',
      createElement(SeasonRaceList, {
        items: [first],
        venuesBySlug,
        params: { season: 2027, page: 1 },
        dayPricesBySlug: { [first.raceDaySlug]: { priceMinor: 2500, currency: 'USD' } },
        now: futureNow,
      }),
    );
    expect(listHtml).toContain('Finished');
    expect(listHtml).not.toContain('From $25');

    const hiHtml = renderLocale(
      'en',
      createElement(SeasonHighlights, {
        items: biggest,
        now: futureNow,
      }),
    );
    expect(hiHtml).toContain('Finished');
    expect(hiHtml).not.toContain('From $');
    expect(hiHtml).not.toContain('From ¥');
  });
});
