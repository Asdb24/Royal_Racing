import { describe, expect, it } from 'vitest';
import { buildSitemapEntries } from './sitemap';

describe('buildSitemapEntries', () => {
  it('generates trilingual entries with x-default and excludes all private/noindex routes', () => {
    const entries = buildSitemapEntries({
      siteUrl: 'https://royal.example/',
      venueSlugs: ['tokyo', 'churchill-downs'],
      horseSlugs: ['deep-impact'],
      jockeySlugs: ['yutaka-take'],
    });

    const urls = entries.map((e) => e.url);
    expect(urls).toContain('https://royal.example/');
    expect(urls).toContain('https://royal.example/ja');
    expect(urls).toContain('https://royal.example/vi');
    expect(urls).toContain('https://royal.example/season');
    expect(urls).toContain('https://royal.example/packages');
    expect(urls).toContain('https://royal.example/resale');
    expect(urls).toContain('https://royal.example/ja/resale');
    expect(urls).toContain('https://royal.example/vi/resale');
    expect(urls).toContain('https://royal.example/ja/venues/tokyo');
    expect(urls).toContain('https://royal.example/vi/horses/deep-impact');
    expect(urls).toContain('https://royal.example/jockeys/yutaka-take');

    const rootEntry = entries.find((e) => e.url === 'https://royal.example/');
    expect(rootEntry?.alternates?.languages).toEqual({
      en: 'https://royal.example/',
      ja: 'https://royal.example/ja',
      vi: 'https://royal.example/vi',
      'x-default': 'https://royal.example/',
    });

    for (const forbidden of [
      '/admin',
      '/gate',
      '/account',
      '/checkout',
      '/orders',
      '/pay',
      '/tickets',
      '/demo',
      '/race-days',
      '/sign-in',
      '/sign-up',
      '/verify',
      '/forgot',
      '/reset',
      '/invoices',
      '/api',
    ]) {
      expect(
        urls.some((u) => new URL(u).pathname.includes(forbidden)),
        `sitemap must exclude ${forbidden}`,
      ).toBe(false);
    }
  });
});
