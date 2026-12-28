import { describe, expect, it } from 'vitest';
import { buildPageMetadata } from '@/i18n/metadata';

describe('buildPageMetadata', () => {
  it('builds canonical and hreflang alternates (with x-default) for home page', () => {
    const enMeta = buildPageMetadata({
      locale: 'en',
      pathname: '/',
      title: 'Royal Racing',
      description: 'Description EN',
    });
    expect(enMeta.title).toBe('Royal Racing');
    expect(enMeta.description).toBe('Description EN');
    expect(enMeta.alternates?.canonical).toBe('/');
    expect(enMeta.alternates?.languages).toEqual({
      en: '/',
      ja: '/ja',
      vi: '/vi',
      'x-default': '/',
    });

    const jaMeta = buildPageMetadata({
      locale: 'ja',
      pathname: '/',
      title: 'Royal Racing',
      description: 'Description JA',
    });
    expect(jaMeta.alternates?.canonical).toBe('/ja');
    expect(jaMeta.alternates?.languages?.['x-default']).toBe('/');

    const viMeta = buildPageMetadata({
      locale: 'vi',
      pathname: '/',
      title: 'Royal Racing',
      description: 'Description VI',
    });
    expect(viMeta.alternates?.canonical).toBe('/vi');
  });

  it('builds canonical and hreflang alternates for nested pages', () => {
    const meta = buildPageMetadata({
      locale: 'ja',
      pathname: '/glossary',
      title: '競馬用語の解説 — Royal Racing',
      description: 'Glossary JA',
    });
    expect(meta.alternates?.canonical).toBe('/ja/glossary');
    expect(meta.alternates?.languages).toEqual({
      en: '/glossary',
      ja: '/ja/glossary',
      vi: '/vi/glossary',
      'x-default': '/glossary',
    });
  });
});
