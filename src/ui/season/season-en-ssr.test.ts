import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { createTestDb } from '@/db/testing';
import { countSeasonRaces } from '@/importer/data-test-fixtures';
import { importAll } from '@/importer/plan';
import { listVenues } from '@/modules/catalog';
import { listRaces } from '@/modules/race-days';
import { queryBiggestRaceDays, queryFilteredVenueCounts } from '@/lib/season-data';
import { SeasonActiveSummary, SeasonFilters, SeasonHighlights, SeasonMap, SeasonRaceList } from './index';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [k: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
  useRouter: () => ({ push: vi.fn() }),
}));

const DATA_DIR = path.resolve(import.meta.dirname, '../../../data');
const RACES_2027 = countSeasonRaces(DATA_DIR, 2027);
const EN_MESSAGES = {
  ...JSON.parse(readFileSync(path.resolve(process.cwd(), 'messages/en/common.json'), 'utf8')),
  ...JSON.parse(readFileSync(path.resolve(process.cwd(), 'messages/en/season.json'), 'utf8')),
};

let db: Db;
beforeAll(async () => {
  db = await createTestDb();
  expect((await importAll(db, DATA_DIR, { write: true })).ok).toBe(true);
}, 30_000);

function renderEn(content: ReactNode): string {
  const IntlProvider = NextIntlClientProvider as ComponentType<Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'>>;
  return renderToStaticMarkup(createElement(IntlProvider, { locale: 'en', messages: EN_MESSAGES, timeZone: 'America/New_York' }, content));
}

describe('Season page English SSR integration', () => {
  it('renders filters, removable chips, US/JP maps without empty insets, and disclosures', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    const [allVenues, races, counts] = await Promise.all([
      listVenues(db), listRaces(db, { page: 1 }, { now }), queryFilteredVenueCounts(db, { page: 1 }, { now }),
    ]);
    const venuesBySlug = Object.fromEntries(allVenues.map((v) => [v.slug, v]));
    const countMap = new Map(counts.map((c) => [c.slug, c.raceCount]));
    const mapVenues = allVenues.filter((v) => (countMap.get(v.slug) ?? 0) > 0).map((v) => ({
      slug: v.slug, nameEn: v.nameEn, nameJa: v.nameJa, country: v.country,
      region: v.region, lat: v.lat, lng: v.lng, raceCount: countMap.get(v.slug) ?? 0,
    }));
    const regions = [...new Map(allVenues.map((v) => [`${v.country}:${v.region}`, { country: v.country, region: v.region }])).values()];
    const html = renderEn(createElement('div', null,
      createElement(SeasonFilters, { params: { season: 2027, country: 'JP', page: 1 }, activeSeason: 2027, regions }),
      createElement(SeasonActiveSummary, { params: { season: 2027, country: 'JP', page: 1 }, activeSeason: 2027, total: races.total, rangeStart: 1, rangeEnd: races.items.length }),
      createElement(SeasonMap, { venues: mapVenues, params: { season: 2027, page: 1 } }),
      createElement(SeasonRaceList, { items: races.items, venuesBySlug, params: { season: 2027, page: 1 } }),
    ));
    expect(html).toContain(`Showing 1–24 of ${RACES_2027.toLocaleString('en-US')} races`);
    expect(html).toContain('Remove filter: Country: Japan');
    expect(html).toContain('value="ungraded"');
    expect(html).toContain('Local races');
    expect(html).toContain('name="discipline"');
    expect(html).toContain('Harness racing');
    expect(html).toContain('Ban&#x27;ei draft racing');
    expect(html).toContain('United States racecourse map');
    expect(html).toContain('Japan racecourse map');
    expect(html).not.toContain('>Alaska<');
    expect(html).not.toContain('>Hawaii<');
    expect(html).not.toContain('>Puerto Rico<');
    expect(html).toMatch(/<details[^>]*>[\s\S]*Find by map/);
    expect(html).toMatch(/<details[^>]*>[\s\S]*Filters \(1\)/);
    expect(html).not.toMatch(/<details[^>]*\bopen\b[^>]*>[\s\S]*Find by map/);
    expect(html).toContain('aria-label="View race day');
    expect(html).not.toMatch(/\b(?:common|season)\.[a-zA-Z0-9_]+\b/);
  });
});

describe('Season race list discipline labels, ungraded display, and highlights locale', () => {
  it('renders BG1 + Ban\'ei, Harness without empty grade, Kasamatsu without badges, and no JA in highlights', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    const [allVenues, baneiRes, harnessRes, kasamatsuRes, biggest] = await Promise.all([
      listVenues(db),
      listRaces(db, { discipline: 'banei', page: 1 }, { now }),
      listRaces(db, { discipline: 'harness', page: 1 }, { now }),
      listRaces(db, { q: 'Oguri Cap Kinen', page: 1 }, { now }),
      queryBiggestRaceDays(db, 2027, { now, limit: 5 }),
    ]);
    const venuesBySlug = Object.fromEntries(allVenues.map((v) => [v.slug, v]));

    const baneiHtml = renderEn(createElement(SeasonRaceList, { items: baneiRes.items.slice(0, 1), venuesBySlug, params: { season: 2027, discipline: 'banei', page: 1 } }));
    expect(baneiHtml).toContain('BG1');
    expect(baneiHtml).toContain('Ban&#x27;ei');

    const harnessHtml = renderEn(createElement(SeasonRaceList, { items: harnessRes.items.slice(0, 1), venuesBySlug, params: { season: 2027, discipline: 'harness', page: 1 } }));
    expect(harnessHtml).toContain('Harness');
    expect(harnessHtml).not.toContain('Grade ');

    const kasHtml = renderEn(createElement(SeasonRaceList, { items: kasamatsuRes.items, venuesBySlug, params: { season: 2027, page: 1 } }));
    expect(kasHtml).toContain('Oguri Cap Kinen');
    expect(kasHtml).not.toContain('Grade ');
    expect(kasHtml).not.toContain('Racing type:');

    const hiHtml = renderEn(createElement(SeasonHighlights, { items: biggest }));
    expect(hiHtml).not.toMatch(/[\u3040-\u30FF\u4E00-\u9FFF]/);
  });
});

describe('Season race list status badges', () => {
  it('shows explicit cancelled and closed labels instead of buy price in race list', async () => {
    const [allVenues, races] = await Promise.all([listVenues(db), listRaces(db, { page: 1 }, { now: new Date('2027-01-01T00:00:00Z') })]);
    const venuesBySlug = Object.fromEntries(allVenues.map((v) => [v.slug, v]));
    const first = races.items[0]!;
    const second = races.items[1]!;
    const html = renderEn(createElement(SeasonRaceList, {
      items: [{ ...first, status: 'cancelled' as const }, { ...second, raceDaySlug: `${second.raceDaySlug}-closed`, status: 'closed' as const }],
      venuesBySlug, params: { season: 2027, page: 1 },
      dayPricesBySlug: { [first.raceDaySlug]: { priceMinor: 2500, currency: 'USD' } },
    }));
    expect(html).toContain('Cancelled');
    expect(html).toContain('Sales closed');
  });
});
