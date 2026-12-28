import { describe, expect, it } from 'vitest';
import {
  buildSeasonFilterChips,
  buildSeasonHref,
  normalizeSearchQuery,
  parseSeasonSearchParams,
} from './season-params';

describe('season-params', () => {
  it('ignores invalid parameters and defaults page to 1', () => {
    expect(
      parseSeasonSearchParams({
        month: '13',
        page: '-1',
        country: 'XX',
        grade: 'G9',
        surface: 'ice',
        view: 'invalid',
      }),
    ).toEqual({ page: 1 });
  });

  it('takes the first value from repeated params', () => {
    expect(
      parseSeasonSearchParams({
        month: ['5', '6'],
        country: ['JP', 'US'],
        q: ['Tokyo', 'Kyoto'],
      }),
    ).toEqual({ month: 5, country: 'JP', q: 'Tokyo', page: 1 });
  });

  it('normalizes half-width katakana, full-width ASCII, spaces, and clamps 5,000-char q', () => {
    expect(normalizeSearchQuery('ﾀﾞｰﾋﾞｰ')).toBe('ダービー');
    expect(normalizeSearchQuery('　ＪＡＰＡＮ　ＣＵＰ　')).toBe('JAPAN CUP');
    const longInput = 'a'.repeat(5000);
    expect(normalizeSearchQuery(longInput)).toHaveLength(100);
    expect(parseSeasonSearchParams({ q: '%_"\'' }).q).toBe('%_"\'');
  });

  it('strips NUL/control bytes and slices by Unicode code points without splitting surrogate pairs', () => {
    expect(normalizeSearchQuery('Tokyo\u0000\u0007Yushun')).toBe('TokyoYushun');
    expect(parseSeasonSearchParams({ region: 'Tok\u0000yo' }).region).toBe('Tokyo');
    const emojiInput = `${'a'.repeat(99)}😀`;
    const sliced = normalizeSearchQuery(emojiInput);
    expect(sliced).toBe(`${'a'.repeat(99)}😀`);
  });

  it('builds clean shareable URLs omitting page=1 and undefined params', () => {
    const href = buildSeasonHref(
      { country: 'JP', month: 5, view: 'all', page: 3 },
      { month: undefined, page: 1 },
    );
    expect(href).toBe('/season?country=JP&view=all');
    expect(buildSeasonHref({ page: 1 })).toBe('/season');
  });
});

describe('season-params filter chips', () => {
  it('builds removable filter chips where removing country also clears region', () => {
    const chips = buildSeasonFilterChips(
      { country: 'US', region: 'Kentucky', grade: 'G1', page: 2 },
      {
        country: (c) => `Country: ${c}`,
        region: (r) => `Region: ${r}`,
        month: (m) => `Month: ${m}`,
        grade: (g) => `Grade: ${g}`,
        surface: (s) => `Surface: ${s}`,
        search: (q) => `Search: ${q}`,
      },
    );
    expect(chips).toHaveLength(3);
    expect(chips[0]?.removeHref).toBe('/season?grade=G1');
    expect(chips[1]?.removeHref).toBe('/season?country=US&grade=G1');
    expect(chips[2]?.removeHref).toBe('/season?country=US&region=Kentucky');
  });
});
