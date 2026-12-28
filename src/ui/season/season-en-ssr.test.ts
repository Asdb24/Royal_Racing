import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement, type ComponentProps, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { createTestDb } from '@/db/testing';
import { importAll } from '@/importer/plan';
import { listVenues } from '@/modules/catalog';
import { listRaces } from '@/modules/race-days';
import { queryFilteredVenueCounts } from '@/lib/season-data';
import { SeasonFilters, SeasonMap, SeasonRaceList } from './index';

vi.mock('@/i18n/navigation', () => ({
  Link: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => createElement('a', { href, ...rest }, children),
  useRouter: () => ({ push: vi.fn() }),
}));

const DATA_DIR = path.resolve(import.meta.dirname, '../../../data');
const EN_MESSAGES = {
  ...JSON.parse(readFileSync(path.resolve(process.cwd(), 'messages/en/common.json'), 'utf8')),
  ...JSON.parse(readFileSync(path.resolve(process.cwd(), 'messages/en/season.json'), 'utf8')),
};

let db: Db;

beforeAll(async () => {
  db = await createTestDb();
  const report = await importAll(db, DATA_DIR, { write: true });
  expect(report.ok).toBe(true);
}, 30_000);

describe('Season page English SSR integration', () => {
  it('renders filters, removable chips, US/JP SVG maps, and grouped race days without leaked keys', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    const [allVenues, races, counts] = await Promise.all([
      listVenues(db),
      listRaces(db, { page: 1 }, { now }),
      queryFilteredVenueCounts(db, { page: 1 }, { now }),
    ]);
    const venuesBySlug = Object.fromEntries(allVenues.map((v) => [v.slug, v]));
    const countMap = new Map(counts.map((c) => [c.slug, c.raceCount]));
    const mapVenues = allVenues
      .filter((v) => (countMap.get(v.slug) ?? 0) > 0)
      .map((v) => ({
        slug: v.slug,
        nameEn: v.nameEn,
        nameJa: v.nameJa,
        country: v.country,
        region: v.region,
        lat: v.lat,
        lng: v.lng,
        raceCount: countMap.get(v.slug) ?? 0,
      }));
    const regions = [...new Map(allVenues.map((v) => [`${v.country}:${v.region}`, { country: v.country, region: v.region }])).values()];

    const content = createElement(
      'div',
      null,
      createElement(SeasonFilters, {
        params: { country: 'JP', page: 1 },
        regions,
        total: races.total,
        rangeStart: 1,
        rangeEnd: races.items.length,
      }),
      createElement(SeasonMap, { venues: mapVenues, params: { page: 1 } }),
      createElement(SeasonRaceList, { items: races.items, venuesBySlug, params: { page: 1 } }),
    );

    const IntlProvider = NextIntlClientProvider as ComponentType<
      Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'>
    >;
    const html = renderToStaticMarkup(
      createElement(
        IntlProvider,
        {
          locale: 'en',
          messages: EN_MESSAGES,
          timeZone: 'America/New_York',
        },
        content,
      ),
    );

    expect(html).toContain('Showing 1–24 of 865 races');
    expect(html).toContain('Remove filter: Country: Japan');
    expect(html).toContain('United States racecourse map');
    expect(html).toContain('Japan racecourse map');
    expect(html).toContain('Alaska');
    expect(html).toContain('Hawaii');
    expect(html).toContain('Puerto Rico');
    expect(html).not.toMatch(/\b(?:common|season)\.[a-zA-Z0-9_]+\b/);
  });
});
