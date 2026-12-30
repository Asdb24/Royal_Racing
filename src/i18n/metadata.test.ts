import { afterEach, expect, it, vi } from 'vitest';
import { buildPageMetadata } from '@/i18n/metadata';

const originalSiteUrl = process.env.SITE_URL;
const originalDbUrl = process.env.DATABASE_URL;

afterEach(() => {
  vi.unstubAllEnvs();
  if (originalSiteUrl === undefined) {
    delete process.env.SITE_URL;
  } else {
    process.env.SITE_URL = originalSiteUrl;
  }
  if (originalDbUrl === undefined) {
    delete process.env.DATABASE_URL;
  } else {
    process.env.DATABASE_URL = originalDbUrl;
  }
});

it('uses runtime SITE_URL for metadataBase without falling back to localhost', () => {
  vi.stubEnv('DATABASE_URL', 'postgres://royal:royal@localhost:5433/royal');
  vi.stubEnv('SITE_URL', 'https://runtime.royalracing.example/');
  vi.stubEnv('AUTH_SECRET', 'metadata-test-secret-0123456789abcdef');
  vi.stubEnv('TICKET_SECRET', 'metadata-ticket-secret-0123456789abcd');
  vi.stubEnv('PAYMENT_SIMULATOR_SECRET', 'metadata-sim-secret-0123456789abcdefg');
  vi.stubEnv('JOBS_SECRET', 'metadata-jobs-secret-0123456789abcdef');
  vi.stubEnv('SMTP_URL', 'smtp://127.0.0.1:1025');
  vi.stubEnv('MAIL_FROM', 'Royal Racing <noreply@royal-racing.example>');

  const meta = buildPageMetadata({
    locale: 'en',
    pathname: '/',
    title: 'Royal Racing',
    description: 'Description EN',
  });

  expect(meta.metadataBase instanceof URL ? meta.metadataBase.origin : meta.metadataBase).toBe(
    'https://runtime.royalracing.example',
  );
  expect(meta.alternates?.canonical).toBe('/');
  expect(meta.alternates?.languages).toEqual({
    en: '/',
    ja: '/ja',
    vi: '/vi',
    'x-default': '/',
  });
});

it('throws when SITE_URL is missing at runtime', () => {
  vi.stubEnv('DATABASE_URL', 'postgres://royal:royal@localhost:5433/royal');
  vi.stubEnv('AUTH_SECRET', 'metadata-test-secret-0123456789abcdef');
  vi.stubEnv('TICKET_SECRET', 'metadata-ticket-secret-0123456789abcd');
  vi.stubEnv('PAYMENT_SIMULATOR_SECRET', 'metadata-sim-secret-0123456789abcdefg');
  vi.stubEnv('JOBS_SECRET', 'metadata-jobs-secret-0123456789abcdef');
  vi.stubEnv('SMTP_URL', 'smtp://127.0.0.1:1025');
  vi.stubEnv('MAIL_FROM', 'Royal Racing <noreply@royal-racing.example>');
  delete process.env.SITE_URL;

  expect(() =>
    buildPageMetadata({
      locale: 'en',
      pathname: '/glossary',
      title: 'Glossary',
      description: 'Desc',
    }),
  ).toThrow(/SITE_URL/);
});

it('builds canonical and hreflang alternates for nested pages', () => {
  const meta = buildPageMetadata({
    locale: 'ja',
    pathname: '/glossary',
    title: '用語解説 | Royal Racing',
    description: 'Glossary JA',
    siteUrl: 'https://tickets.royalracing.example',
  });

  expect(meta.metadataBase instanceof URL ? meta.metadataBase.origin : meta.metadataBase).toBe(
    'https://tickets.royalracing.example',
  );
  expect(meta.alternates?.canonical).toBe('/ja/glossary');
  expect(meta.alternates?.languages).toEqual({
    en: '/glossary',
    ja: '/ja/glossary',
    vi: '/vi/glossary',
    'x-default': '/glossary',
  });
  expect(meta.openGraph).toMatchObject({
    title: '用語解説 | Royal Racing',
    description: 'Glossary JA',
    url: '/ja/glossary',
    siteName: 'Royal Racing',
    locale: 'ja_JP',
    type: 'website',
    images: [{ url: '/opengraph-image', width: 1200, height: 630, alt: 'Royal Racing' }],
  });
  expect(meta.twitter).toMatchObject({
    card: 'summary_large_image',
    images: ['/opengraph-image'],
  });
});

it('normalizes repeated slashes, backslashes, and dot segments in localizedPath', async () => {
  const { localizedPath } = await import('@/i18n/paths');
  expect(localizedPath('en', '/..//evil.com')).toBe('/evil.com');
  expect(localizedPath('en', '/a//b/')).toBe('/a/b');
  expect(localizedPath('ja', '\\glossary//')).toBe('/ja/glossary');
});

it('encodes ? and # inside path slugs without double-encoding (SEO-4)', async () => {
  const { localizedPath } = await import('@/i18n/paths');
  expect(localizedPath('en', '/venues/foo?bar#baz')).toBe('/venues/foo%3Fbar%23baz');
  expect(localizedPath('en', '/venues/foo%3Fbar%23baz')).toBe('/venues/foo%3Fbar%23baz');
  const meta = buildPageMetadata({
    locale: 'ja',
    pathname: '/venues/foo?bar#baz',
    title: 'Venue',
    description: 'Desc',
    siteUrl: 'https://tickets.royalracing.example',
  });
  expect(meta.alternates?.canonical).toBe('/ja/venues/foo%3Fbar%23baz');
  expect(meta.alternates?.languages).toEqual({
    en: '/venues/foo%3Fbar%23baz',
    ja: '/ja/venues/foo%3Fbar%23baz',
    vi: '/vi/venues/foo%3Fbar%23baz',
    'x-default': '/venues/foo%3Fbar%23baz',
  });
});
