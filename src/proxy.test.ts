import { NextRequest, NextResponse } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { entityExistsForPathMock } = vi.hoisted(() => ({
  entityExistsForPathMock: vi.fn<(pathname: string) => Promise<boolean>>(async () => true),
}));

vi.mock('next-intl/middleware', () => ({
  default: () => () => NextResponse.next(),
}));

vi.mock('./lib/entity-exists', () => ({
  entityExistsForPath: entityExistsForPathMock,
}));

import proxy, { config } from './proxy';

afterEach(() => {
  vi.unstubAllEnvs();
  entityExistsForPathMock.mockReset();
  entityExistsForPathMock.mockResolvedValue(true);
});

function expectSecurityHeaders(response: Response): void {
  expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  expect(response.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
  expect(response.headers.get('permissions-policy')).toBe(
    'camera=(), microphone=(), geolocation=()',
  );
  expect(response.headers.get('x-rr-pathname')).toBeNull();
  expect(response.headers.get('x-rr-search')).toBeNull();
  expect(response.headers.get('x-rr-locale')).toBeNull();
  expect(response.headers.get('x-nonce')).toBeNull();
}

describe('proxy', () => {
  it('returns 400 with security headers for malformed percent-encoding including /en/%ZZ', async () => {
    for (const path of ['/en/%ZZ', '/en/%E0%A4%A', '/%ZZ', '/ja/%E0%A4%A']) {
      const response = await proxy(new NextRequest(`http://localhost:3170${path}`));
      expect(response.status, `status for ${path}`).toBe(400);
      expectSecurityHeaders(response);
    }
  });

  it('collapses /en/ into a single 308 redirect directly to / with security headers', async () => {
    const response = await proxy(new NextRequest('http://localhost:3170/en/'));
    expect(response.status).toBe(308);
    expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/');
    expectSecurityHeaders(response);
  });

  it('canonicalizes trailing slashes and duplicate slashes with 308 and security headers', async () => {
    for (const [from, expected] of [
      ['/glossary/', '/glossary'],
      ['/ja/', '/ja'],
      ['/vi/', '/vi'],
      ['/glossary//sub', '/glossary/sub'],
      ['/en/glossary//sub', '/glossary/sub'],
    ] as const) {
      const response = await proxy(new NextRequest(`http://localhost:3170${from}`));
      expect(response.status, `status for ${from}`).toBe(308);
      expect(new URL(response.headers.get('location') ?? '').pathname, `location for ${from}`).toBe(
        expected,
      );
      expectSecurityHeaders(response);
    }
  });
});

describe('proxy private noindex headers', () => {
  it('sets noindex and private no-store headers on private commerce routes in all locales', async () => {
    const paths = [
      '/checkout/RR23456789',
      '/ja/checkout/RR23456789',
      '/vi/checkout/RR23456789',
      '/orders/RR23456789',
      '/ja/orders/RR23456789',
      '/vi/orders/RR23456789',
      '/pay/simulator/sim_1_RR23456789',
      '/ja/pay/simulator/sim_1_RR23456789',
      '/vi/pay/simulator/sim_1_RR23456789',
      '/tickets',
      '/ja/tickets',
      '/vi/tickets',
      '/invoices/verify/sample-token',
      '/ja/invoices/verify/sample-token',
      '/vi/invoices/verify/sample-token',
      '/account',
      '/ja/account',
      '/vi/account',
      '/sign-in',
      '/ja/sign-in',
      '/vi/sign-in',
      '/sign-up',
      '/ja/sign-up',
      '/vi/sign-up',
      '/verify',
      '/ja/verify',
      '/vi/verify',
      '/forgot',
      '/ja/forgot',
      '/vi/forgot',
      '/reset',
      '/ja/reset',
      '/vi/reset',
      '/race-days/tokyo-2027-05-30',
      '/ja/race-days/tokyo-2027-05-30',
      '/vi/race-days/tokyo-2027-05-30',
    ] as const;

    for (const path of paths) {
      const response = await proxy(new NextRequest(`http://localhost:3150${path}`));
      expect(response.headers.get('x-robots-tag'), `robots for ${path}`).toBe(
        'noindex, nofollow',
      );
      expect(response.headers.get('cache-control'), `cache-control for ${path}`).toBe(
        'private, no-store, must-revalidate',
      );
      expectSecurityHeaders(response);
    }
  });
});

describe('proxy API headers and dynamic entity existence', () => {
  it('matches /api routes and applies runtime SITE_URL-based HSTS and security headers (C23)', async () => {
    expect(new RegExp(`^${config.matcher[0]}$`).test('/api/health')).toBe(true);

    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SITE_URL', 'https://example.com');
    for (const path of ['/api/health', '/api/internal/revalidate']) {
      const response = await proxy(new NextRequest(`https://example.com${path}`));
      expect(response.status, `status for ${path}`).toBe(200);
      expectSecurityHeaders(response);
      expect(response.headers.get('strict-transport-security')).toBe('max-age=63072000');
    }

    vi.stubEnv('SITE_URL', 'http://127.0.0.1:3230');
    for (const path of ['/api/health', '/api/internal/revalidate']) {
      const response = await proxy(new NextRequest(`http://127.0.0.1:3230${path}`));
      expect(response.status, `status for ${path}`).toBe(200);
      expectSecurityHeaders(response);
      expect(response.headers.get('strict-transport-security')).toBeNull();
    }
  });

  it('rewrites missing dynamic entity slugs to /__rr/not-found preserving locale and pathname (P1-2)', async () => {
    entityExistsForPathMock.mockResolvedValue(false);

    for (const [path, expectedLocale, expectedStripped] of [
      ['/vi/venues/nonexistent', 'vi', '/venues/nonexistent'],
      ['/ja/race-days/nonexistent', 'ja', '/race-days/nonexistent'],
      ['/horses/nonexistent', 'en', '/horses/nonexistent'],
      ['/vi/jockeys/nonexistent', 'vi', '/jockeys/nonexistent'],
    ] as const) {
      const response = await proxy(new NextRequest(`http://localhost:3170${path}`));
      const rewriteTarget = response.headers.get('x-middleware-rewrite');
      expect(rewriteTarget, `rewrite target for ${path}`).not.toBeNull();
      expect(new URL(rewriteTarget!).pathname).toBe('/__rr/not-found');
      expect(response.headers.get('x-middleware-request-x-rr-locale')).toBe(expectedLocale);
      expect(response.headers.get('x-middleware-request-x-rr-pathname')).toBe(expectedStripped);
      expectSecurityHeaders(response);
    }
  });

  it('continues normally for existing slugs (P1-2)', async () => {
    entityExistsForPathMock.mockResolvedValueOnce(true);
    const existing = await proxy(new NextRequest('http://localhost:3170/venues/tokyo'));
    expect(existing.headers.get('x-middleware-rewrite')).toBeNull();
    expectSecurityHeaders(existing);
  });
});

it('propagates valid x-request-id and replaces missing or malformed headers', async () => {
  expect((await proxy(new NextRequest('http://localhost:3150/', { headers: { 'x-request-id': 'req-from-edge-01' } }))).headers.get('x-request-id')).toBe('req-from-edge-01');
  expect((await proxy(new NextRequest('http://localhost:3150/'))).headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
  expect((await proxy(new NextRequest('http://localhost:3150/', { headers: { 'x-request-id': 'bad id' } }))).headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
});

it('sets noindex headers on account, auth, and demo routes across all locales', async () => {
  const sections = ['/account', '/sign-in', '/sign-up', '/verify', '/forgot', '/reset', '/demo'] as const;
  for (const prefix of ['', '/ja', '/vi'] as const) {
    for (const section of sections) {
      const response = await proxy(new NextRequest(`http://localhost:3150${prefix}${section}`));
      expect(response.headers.get('x-robots-tag'), `robots for ${prefix}${section}`).toBe('noindex, nofollow');
      expect(response.headers.get('cache-control'), `cache-control for ${prefix}${section}`).toBe('private, no-store, must-revalidate');
    }
  }
});

it('sets Referrer-Policy: same-origin and noindex on /tickets/transfer across all locales', async () => {
  for (const path of [
    '/tickets/transfer/sample-token',
    '/ja/tickets/transfer/sample-token',
    '/vi/tickets/transfer/sample-token',
  ] as const) {
    const response = await proxy(new NextRequest(`http://localhost:3150${path}`));
    expect(response.headers.get('referrer-policy'), `referrer for ${path}`).toBe('same-origin');
    expect(response.headers.get('x-robots-tag'), `robots for ${path}`).toBe('noindex, nofollow');
    expect(response.headers.get('cache-control'), `cache-control for ${path}`).toBe(
      'private, no-store, must-revalidate',
    );
  }
});

it('sets Referrer-Policy: same-origin and noindex on /account/waitlist across all locales', async () => {
  for (const path of [
    '/account/waitlist',
    '/ja/account/waitlist',
    '/vi/account/waitlist',
  ] as const) {
    const response = await proxy(new NextRequest(`http://localhost:3150${path}`));
    expect(response.headers.get('referrer-policy'), `referrer for ${path}`).toBe('same-origin');
    expect(response.headers.get('x-robots-tag'), `robots for ${path}`).toBe('noindex, nofollow');
    expect(response.headers.get('cache-control'), `cache-control for ${path}`).toBe(
      'private, no-store, must-revalidate',
    );
  }
});

it('excludes sitemap, robots, and social images from proxy matcher', () => {
  const matcherRe = new RegExp(`^${config.matcher[0]!}$`);
  for (const excluded of ['/sitemap.xml', '/robots.txt', '/opengraph-image', '/twitter-image']) {
    expect(matcherRe.test(excluded)).toBe(false);
  }
  expect(matcherRe.test('/season')).toBe(true);
  expect(matcherRe.test('/ja/venues')).toBe(true);
});

it('applies private noindex and camera headers to percent-encoded section paths (OP-8)', async () => {
  for (const encodedPath of ['/ja/%61dmin', '/%61dmin', '/%64emo', '/vi/%63heckout/RR23456789']) {
    const response = await proxy(new NextRequest(`http://localhost:3150${encodedPath}`));
    expect(response.headers.get('x-robots-tag'), `robots for ${encodedPath}`).toBe('noindex, nofollow');
    expect(response.headers.get('cache-control'), `cache-control for ${encodedPath}`).toBe(
      'private, no-store, must-revalidate',
    );
  }
  const gateResponse = await proxy(new NextRequest('http://localhost:3150/ja/%67ate'));
  expect(gateResponse.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  expect(gateResponse.headers.get('permissions-policy')).toContain('camera=(self)');
});
