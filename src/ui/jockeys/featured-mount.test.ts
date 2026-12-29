import { describe, expect, it } from 'vitest';
import {
  JOCKEY_PAGE_SIZE,
  paginateJockeys,
  parseJockeyFilters,
  pickFeaturedMount,
  sortMountsChronologically,
  sortMountsForDisplay,
} from './featured-mount';

const MOUNTS = [
  { slug: 'haru-urara', name: 'Haru Urara', foaledYear: 1996, legend: false, wins: 0, starts: 113 },
  { slug: 'oguri-cap', name: 'Oguri Cap', foaledYear: 1985, legend: true, wins: 22, starts: 32 },
  { slug: 'deep-impact', name: 'Deep Impact', foaledYear: 2002, legend: true, wins: 12, starts: 14 },
  { slug: 'kitasan-black', name: 'Kitasan Black', foaledYear: 2012, legend: true, wins: 12, starts: 20 },
  { slug: 'copano-kicking', name: 'Copano Kicking', foaledYear: 2015, legend: false, wins: 10, starts: 25 },
];

describe('parseJockeyFilters', () => {
  it('ignores invalid country and page parameters', () => {
    expect(parseJockeyFilters({ country: 'GB', page: '0' })).toEqual({ page: 1 });
    expect(parseJockeyFilters({ country: 'us', q: '  Sm\u0000ith  ', page: '2' })).toEqual({
      country: 'US',
      q: 'Smith',
      page: 2,
    });
  });

  it('M4: truncates search queries on Unicode code-point boundaries without orphan surrogates', () => {
    const parsed = parseJockeyFilters({ q: `${'a'.repeat(79)}🏇` });
    expect(parsed.q?.isWellFormed()).toBe(true);
    expect(parsed.q).toBe(`${'a'.repeat(79)}🏇`);
  });
});

describe('pickFeaturedMount and sortMountsForDisplay', () => {
  it('picks legend first, then most wins, then most starts, then name', () => {
    expect(pickFeaturedMount(MOUNTS)?.slug).toBe('oguri-cap');
    expect(
      pickFeaturedMount([
        { slug: 'deep-impact', name: 'Deep Impact', legend: true, wins: 12, starts: 14 },
        { slug: 'kitasan-black', name: 'Kitasan Black', legend: true, wins: 12, starts: 20 },
      ])?.slug,
    ).toBe('kitasan-black');
    expect(pickFeaturedMount([])).toBeNull();
  });

  it('sorts mounts without mutating input array', () => {
    const sorted = sortMountsForDisplay(MOUNTS);
    expect(sorted.map((m) => m.slug)).toEqual([
      'oguri-cap',
      'kitasan-black',
      'deep-impact',
      'copano-kicking',
      'haru-urara',
    ]);
    expect(MOUNTS[0]?.slug).toBe('haru-urara');
  });

  it('sorts mounts chronologically by foaledYear ascending without mutating input', () => {
    const sorted = sortMountsChronologically(MOUNTS);
    expect(sorted.map((m) => m.slug)).toEqual([
      'oguri-cap',
      'haru-urara',
      'deep-impact',
      'kitasan-black',
      'copano-kicking',
    ]);
    expect(MOUNTS[0]?.slug).toBe('haru-urara');
  });
});

describe('paginateJockeys', () => {
  it('clamps page and handles empty input', () => {
    const items = Array.from({ length: JOCKEY_PAGE_SIZE + 2 }, (_, i) => i);
    expect(paginateJockeys(items, 99)).toMatchObject({
      page: 2,
      pages: 2,
      from: JOCKEY_PAGE_SIZE + 1,
      to: JOCKEY_PAGE_SIZE + 2,
    });
    expect(paginateJockeys([], 3)).toEqual({ items: [], total: 0, page: 1, pages: 1, from: 0, to: 0 });
  });
});
