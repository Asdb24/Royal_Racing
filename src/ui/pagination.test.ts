import { describe, expect, it, vi } from 'vitest';

vi.mock('@/i18n/navigation', () => ({
  Link: () => null,
}));

import { buildPageHref, visiblePageItems } from './pagination';

describe('buildPageHref', () => {
  it('omits page param for page 1 and preserves active search params', () => {
    expect(buildPageHref('/season', { country: 'JP', grade: 'G1' }, 1)).toBe(
      '/season?country=JP&grade=G1',
    );
    expect(buildPageHref('/season', {}, 1)).toBe('/season');
    expect(buildPageHref('/season', { country: 'JP', month: '5' }, 3)).toBe(
      '/season?country=JP&month=5&page=3',
    );
  });

  it('skips undefined, empty, and old page params cleanly', () => {
    expect(buildPageHref('/season', { page: '9', q: '', surface: undefined, grade: 'G2' }, 2)).toBe(
      '/season?grade=G2&page=2',
    );
  });
});

describe('visiblePageItems', () => {
  it('shows all pages when total pages fit cleanly', () => {
    expect(visiblePageItems(1, 5)).toEqual([1, 2, 3, 4, 5]);
  });

  it('inserts ellipsis gaps around the current page window for large totals', () => {
    expect(visiblePageItems(1, 20)).toEqual([1, 2, 3, 'ellipsis', 20]);
    expect(visiblePageItems(10, 20)).toEqual([1, 'ellipsis', 9, 10, 11, 'ellipsis', 20]);
    expect(visiblePageItems(20, 20)).toEqual([1, 'ellipsis', 18, 19, 20]);
  });
});
