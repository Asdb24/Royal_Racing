import { describe, expect, it } from 'vitest';
import {
  filterHorsesByStatus,
  HORSE_PAGE_SIZE,
  isWinlessHorse,
  paginateHorses,
  parseHorseFilters,
} from './horse-filters';

describe('parseHorseFilters', () => {
  it('sanitizes invalid params and defaults sort to name and page to 1', () => {
    expect(
      parseHorseFilters({
        country: 'FR',
        status: 'unknown',
        legend: 'maybe',
        sort: 'hack',
        page: '-2',
      }),
    ).toEqual({ sort: 'name', page: 1 });
  });

  it('parses valid filter values including legends checkbox', () => {
    expect(
      parseHorseFilters({
        country: 'jp',
        status: 'retired',
        legend: '1',
        sort: 'wins',
        q: '  Deep\u0000  ',
        page: '2',
      }),
    ).toEqual({
      country: 'JP',
      status: 'retired',
      legend: true,
      sort: 'wins',
      q: 'Deep',
      page: 2,
    });
  });

  it('M4: truncates search queries on Unicode code-point boundaries without orphan surrogates', () => {
    const parsed = parseHorseFilters({ q: `${'a'.repeat(79)}🏇` });
    expect(parsed.q?.isWellFormed()).toBe(true);
    expect(parsed.q).toBe(`${'a'.repeat(79)}🏇`);
  });
});

describe('filterHorsesByStatus and isWinlessHorse', () => {
  const sample = [
    { slug: 'haru-urara', active: false, starts: 113, wins: 0 },
    { slug: 'deep-impact', active: false, starts: 14, wins: 12 },
    { slug: 'deterministic', active: true, starts: 18, wins: 11 },
  ];

  it('filters active and retired horses accurately', () => {
    expect(filterHorsesByStatus(sample, 'active').map((h) => h.slug)).toEqual(['deterministic']);
    expect(filterHorsesByStatus(sample, 'retired').map((h) => h.slug)).toEqual(['haru-urara', 'deep-impact']);
    expect(filterHorsesByStatus(sample, undefined)).toHaveLength(3);
  });

  it('identifies horses with starts > 0 and wins === 0', () => {
    expect(isWinlessHorse({ starts: 113, wins: 0 })).toBe(true);
    expect(isWinlessHorse({ starts: 0, wins: 0 })).toBe(false);
    expect(isWinlessHorse({ starts: 14, wins: 12 })).toBe(false);
  });
});

describe('paginateHorses', () => {
  it('clamps page and calculates display range', () => {
    const items = Array.from({ length: HORSE_PAGE_SIZE + 3 }, (_, i) => i);
    const result = paginateHorses(items, 5);
    expect(result.page).toBe(2);
    expect(result.pages).toBe(2);
    expect(result.from).toBe(HORSE_PAGE_SIZE + 1);
    expect(result.to).toBe(HORSE_PAGE_SIZE + 3);
    expect(result.items).toHaveLength(3);
  });
});
