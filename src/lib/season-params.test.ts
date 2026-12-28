import { describe, expect, it } from 'vitest';
import {
  buildSeasonFilterChips,
  buildSeasonHref,
  countActiveAdvancedFilters,
  normalizeSearchQuery,
  parseSeasonSearchParams,
} from './season-params';

describe('season-params parsing', () => {
  it('ignores invalid parameters and defaults page to 1', () => {
    expect(
      parseSeasonSearchParams({ month: '13', page: '-1', country: 'XX', grade: 'G9', surface: 'ice', view: 'invalid' }),
    ).toEqual({ page: 1 });
  });

  it('takes the first value from repeated params', () => {
    expect(
      parseSeasonSearchParams({ month: ['5', '6'], country: ['JP', 'US'], q: ['Tokyo', 'Kyoto'] }),
    ).toEqual({ month: 5, country: 'JP', q: 'Tokyo', page: 1 });
  });

  it('normalizes half-width katakana, full-width ASCII, spaces, and clamps 5,000-char q', () => {
    expect(normalizeSearchQuery('ﾀﾞｰﾋﾞｰ')).toBe('ダービー');
    expect(normalizeSearchQuery('　ＪＡＰＡＮ　ＣＵＰ　')).toBe('JAPAN CUP');
    expect(normalizeSearchQuery('a'.repeat(5000))).toHaveLength(100);
    expect(parseSeasonSearchParams({ q: '%_"\'' }).q).toBe('%_"\'');
  });

  it('strips NUL/control bytes and slices by Unicode code points without splitting surrogate pairs', () => {
    expect(normalizeSearchQuery('Tokyo\u0000\u0007Yushun')).toBe('TokyoYushun');
    expect(parseSeasonSearchParams({ region: 'Tok\u0000yo' }).region).toBe('Tokyo');
    expect(normalizeSearchQuery(`${'a'.repeat(99)}😀`)).toBe(`${'a'.repeat(99)}😀`);
  });
});

describe('season-params urls, seasons, and chips', () => {
  it('builds clean shareable URLs omitting page=1 and undefined params', () => {
    expect(buildSeasonHref({ country: 'JP', month: 5, view: 'all', page: 3 }, { month: undefined, page: 1 })).toBe(
      '/season?country=JP&view=all',
    );
    expect(buildSeasonHref({ page: 1 })).toBe('/season');
  });

  it('parses valid season years, ignores invalid ones, and preserves season in hrefs', () => {
    expect(parseSeasonSearchParams({ season: '2028' }).season).toBe(2028);
    expect(parseSeasonSearchParams({ season: '2027', view: 'all' })).toEqual({ season: 2027, view: 'all', page: 1 });
    expect(parseSeasonSearchParams({ season: '99' }).season).toBeUndefined();
    expect(parseSeasonSearchParams({ season: 'abc' }).season).toBeUndefined();
    expect(buildSeasonHref({ season: 2028, country: 'JP', page: 2 }, { page: 1 })).toBe('/season?season=2028&country=JP');
  });

  it('counts only advanced filters inside the mobile Filters disclosure', () => {
    expect(countActiveAdvancedFilters({ page: 1 })).toBe(0);
    expect(countActiveAdvancedFilters({ q: 'Derby', page: 1 })).toBe(0);
    expect(countActiveAdvancedFilters({ country: 'US', grade: 'G1', q: 'Derby', page: 1 })).toBe(2);
    expect(countActiveAdvancedFilters({ country: 'US', region: 'Kentucky', month: 5, grade: 'G1', surface: 'dirt', page: 1 })).toBe(5);
  });

  it('builds removable filter chips where removing country also clears region', () => {
    const chips = buildSeasonFilterChips(
      { country: 'US', region: 'Kentucky', grade: 'G1', page: 2 },
      {
        country: (c) => `Country: ${c}`, region: (r) => `Region: ${r}`, month: (m) => `Month: ${m}`,
        grade: (g) => `Grade: ${g}`, surface: (s) => `Surface: ${s}`, search: (q) => `Search: ${q}`,
      },
    );
    expect(chips).toHaveLength(3);
    expect(chips[0]?.removeHref).toBe('/season?grade=G1');
    expect(chips[1]?.removeHref).toBe('/season?country=US&grade=G1');
    expect(chips[2]?.removeHref).toBe('/season?country=US&region=Kentucky');
  });
});
