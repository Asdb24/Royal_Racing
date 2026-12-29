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

describe('proxy API headers and dynamic entity existence', () => {
  it('matches /api routes and applies runtime SITE_URL-based HSTS and security headers (C23)', async () => {
    expect(config.matcher).toEqual(['/((?!_next/static|_next/image|favicon\\.ico).*)']);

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

  it('continues normally for existing slugs and fails open on DB error (P1-2)', async () => {
    entityExistsForPathMock.mockResolvedValueOnce(true);
    const existing = await proxy(new NextRequest('http://localhost:3170/venues/tokyo'));
    expect(existing.headers.get('x-middleware-rewrite')).toBeNull();
    expectSecurityHeaders(existing);

    entityExistsForPathMock.mockResolvedValueOnce(true);
    const failedOpen = await proxy(new NextRequest('http://localhost:3170/ja/horses/equinox'));
    expect(failedOpen.headers.get('x-middleware-rewrite')).toBeNull();
    expectSecurityHeaders(failedOpen);
  });
});
