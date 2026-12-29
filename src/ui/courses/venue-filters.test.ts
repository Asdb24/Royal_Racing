import { describe, expect, it } from 'vitest';
import type { VenueListItem } from '@/modules/catalog';
import {
  extractRegionOptions,
  filterVenues,
  paginateVenues,
  parseVenueFilters,
  VENUE_PAGE_SIZE,
} from './venue-filters';

function makeVenue(overrides: Partial<VenueListItem>): VenueListItem {
  return {
    id: 1,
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
    discipline: 'gallop',
    disciplines: ['gallop'],
    organiser: 'JRA',
    status: 'active',
    circumferenceM: 2083,
    nextRaceDate: '2027-01-30',
    raceCount: 25,
    ...overrides,
  };
}

const SAMPLE_VENUES: VenueListItem[] = [
  makeVenue({ id: 1, slug: 'tokyo', nameEn: 'Tokyo Racecourse', nameJa: '東京競馬場', country: 'JP', region: 'Tokyo', surface: ['turf', 'dirt'], status: 'active' }),
  makeVenue({ id: 2, slug: 'obihiro', nameEn: 'Obihiro Racecourse', nameJa: '帯広競馬場', country: 'JP', region: 'Hokkaido', surface: ['dirt'], direction: 'straight', discipline: 'banei', disciplines: ['banei'], organiser: 'NAR', raceCount: 0 }),
  makeVenue({ id: 3, slug: 'hialeah-park', nameEn: 'Hialeah Park', nameJa: null, country: 'US', region: 'Florida', surface: ['turf', 'dirt'], status: 'closed', organiser: 'US', raceCount: 0 }),
  makeVenue({ id: 4, slug: 'presque-isle', nameEn: 'Presque Isle Downs', nameJa: null, country: 'US', region: 'Pennsylvania', surface: ['synthetic'], status: 'seasonal', organiser: 'US', raceCount: 2 }),
  makeVenue({ id: 5, slug: 'churchill-downs', nameEn: 'Churchill Downs', nameJa: 'チャーチルダウンズ競馬場', country: 'US', region: 'Kentucky', surface: ['dirt', 'turf'], status: 'active', organiser: 'US' }),
  makeVenue({ id: 6, slug: 'ohi', nameEn: 'Ohi Racecourse', nameJa: '大井競馬場', country: 'JP', region: 'Tokyo', surface: ['dirt'], status: 'active', organiser: 'NAR' }),
];

describe('parseVenueFilters', () => {
  it('ignores invalid parameters and normalizes defaults', () => {
    expect(
      parseVenueFilters({
        country: 'XX',
        status: 'broken',
        surface: 'lava',
        sort: 'hack',
        page: '-5',
      }),
    ).toEqual({ sort: 'upcoming', page: 1 });
  });

  it('keeps valid filters and takes the first value from arrays', () => {
    expect(
      parseVenueFilters({
        country: ['jp', 'US'],
        region: '  Tokyo ',
        status: 'closed',
        surface: 'synthetic',
        sort: 'name',
        q: '  帯広  ',
        page: '3',
      }),
    ).toEqual({
      country: 'JP',
      region: 'Tokyo',
      status: 'closed',
      surface: 'synthetic',
      sort: 'name',
      q: '帯広',
      page: 3,
    });
  });

  it('treats non-numeric page as 1 and caps excessive search length safely', () => {
    const parsed = parseVenueFilters({ page: 'abc', q: 'a'.repeat(150) });
    expect(parsed.page).toBe(1);
    expect(parsed.sort).toBe('upcoming');
    expect(parsed.q?.length).toBeLessThanOrEqual(80);
    expect(parseVenueFilters({ q: 'to\u0000kyo', region: 'Ky\u0000oto' })).toEqual({
      q: 'tokyo',
      region: 'Kyoto',
      sort: 'upcoming',
      page: 1,
    });
  });

  it('M4: truncates search queries on Unicode code-point boundaries without orphan surrogates', () => {
    const parsed = parseVenueFilters({ q: `${'a'.repeat(79)}🏇` });
    expect(parsed.q?.isWellFormed()).toBe(true);
    expect(parsed.q).toBe(`${'a'.repeat(79)}🏇`);
  });

  it('C5: normalizes whitespace and NFKC in region via sanitizeTextInput', () => {
    expect(parseVenueFilters({ region: 'New   York' }).region).toBe('New York');
    expect(parseVenueFilters({ region: 'Ｎｅｗ　Ｙｏｒｋ' }).region).toBe('New York');
    expect(parseVenueFilters({ region: '   ' }).region).toBeUndefined();
  });
});

describe('filterVenues', () => {
  it('filters by country, status, surface, and region', () => {
    expect(filterVenues(SAMPLE_VENUES, { country: 'JP', sort: 'upcoming', page: 1 }).map((v) => v.slug)).toEqual(['tokyo', 'obihiro', 'ohi']);
    expect(filterVenues(SAMPLE_VENUES, { status: 'closed', sort: 'upcoming', page: 1 }).map((v) => v.slug)).toEqual(['hialeah-park']);
    expect(filterVenues(SAMPLE_VENUES, { surface: 'synthetic', sort: 'upcoming', page: 1 }).map((v) => v.slug)).toEqual(['presque-isle']);
    expect(filterVenues(SAMPLE_VENUES, { region: 'Florida', sort: 'upcoming', page: 1 }).map((v) => v.slug)).toEqual(['hialeah-park']);
  });

  it('searches English name, Japanese name, and region case-insensitively without wildcards', () => {
    expect(filterVenues(SAMPLE_VENUES, { q: 'hialeah', sort: 'upcoming', page: 1 }).map((v) => v.slug)).toEqual(['hialeah-park']);
    expect(filterVenues(SAMPLE_VENUES, { q: '帯広', sort: 'upcoming', page: 1 }).map((v) => v.slug)).toEqual(['obihiro']);
    expect(filterVenues(SAMPLE_VENUES, { q: 'pennsylvania', sort: 'upcoming', page: 1 }).map((v) => v.slug)).toEqual(['presque-isle']);
    expect(filterVenues(SAMPLE_VENUES, { q: '100%', sort: 'upcoming', page: 1 })).toEqual([]);
  });

  it('M1: matches full-width ASCII and half-width katakana with NFKC normalization', () => {
    expect(filterVenues(SAMPLE_VENUES, { q: 'Ｔｏｋｙｏ', sort: 'upcoming', page: 1 }).map((v) => v.slug)).toEqual(['tokyo', 'ohi']);
    expect(filterVenues(SAMPLE_VENUES, { q: 'Ｃｈｕｒｃｈｉｌｌ', sort: 'upcoming', page: 1 }).map((v) => v.slug)).toEqual(['churchill-downs']);
    expect(filterVenues(SAMPLE_VENUES, { q: 'Ｏｈｉ', sort: 'upcoming', page: 1 }).map((v) => v.slug)).toEqual(['ohi']);
    expect(filterVenues(SAMPLE_VENUES, { q: 'ﾁｬｰﾁﾙﾀﾞｳﾝｽﾞ', sort: 'upcoming', page: 1 }).map((v) => v.slug)).toEqual(['churchill-downs']);
  });
});

describe('extractRegionOptions', () => {
  it('returns sorted unique regions scoped by selected country', () => {
    expect(extractRegionOptions(SAMPLE_VENUES, 'JP')).toEqual(['Hokkaido', 'Tokyo']);
    expect(extractRegionOptions(SAMPLE_VENUES, 'US')).toEqual(['Florida', 'Kentucky', 'Pennsylvania']);
    expect(extractRegionOptions(SAMPLE_VENUES)).toEqual(['Florida', 'Hokkaido', 'Kentucky', 'Pennsylvania', 'Tokyo']);
  });
});

describe('paginateVenues', () => {
  it('clamps page numbers and slices by VENUE_PAGE_SIZE', () => {
    const many = Array.from({ length: VENUE_PAGE_SIZE + 5 }, (_, idx) =>
      makeVenue({ id: idx + 1, slug: `v-${idx + 1}`, nameEn: `Venue ${idx + 1}` }),
    );
    const overflow = paginateVenues(many, 999);
    expect(overflow.page).toBe(2);
    expect(overflow.pages).toBe(2);
    expect(overflow.items).toHaveLength(5);
    expect(overflow.from).toBe(VENUE_PAGE_SIZE + 1);
    expect(overflow.to).toBe(VENUE_PAGE_SIZE + 5);

    const empty = paginateVenues([], 2);
    expect(empty).toEqual({ items: [], total: 0, page: 1, pages: 1, from: 0, to: 0 });
  });
});
