import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) => {
    if (key === 'nav') return 'Pagination';
    if (key === 'previous') return 'Previous';
    if (key === 'next') return 'Next';
    if (key === 'page') return `Page ${values?.page}`;
    if (key === 'status') return `Page ${values?.page} of ${values?.pages}`;
    return key;
  },
}));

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
}));

import { buildPageHref, Pagination, visiblePageItems } from './pagination';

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

describe('Pagination responsive rendering', () => {
  it('collapses page numbers on narrow screens and keeps prev/status/next on one row with 44px targets', () => {
    const html = renderToStaticMarkup(
      createElement(Pagination, { pathname: '/season', page: 5, pages: 20 }),
    );
    expect(html).toMatch(/<ul[^>]*\bhidden\b[^>]*\bmin-\[640px\]:flex\b/);
    expect(html).toContain('whitespace-nowrap');
    expect(html).toContain('min-h-[44px]');
    expect(html).toContain('min-w-[44px]');
    expect(html).toContain('Previous');
    expect(html).toContain('Page 5 of 20');
    expect(html).toContain('Next');
  });
});
