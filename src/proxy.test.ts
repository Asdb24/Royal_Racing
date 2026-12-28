import { NextRequest, NextResponse } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl/middleware', () => ({
  default: () => () => NextResponse.next(),
}));

import proxy from './proxy';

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
  it('returns 400 with security headers for malformed percent-encoding including /en/%ZZ', () => {
    for (const path of ['/en/%ZZ', '/en/%E0%A4%A', '/%ZZ', '/ja/%E0%A4%A']) {
      const response = proxy(new NextRequest(`http://localhost:3170${path}`));
      expect(response.status, `status for ${path}`).toBe(400);
      expectSecurityHeaders(response);
    }
  });

  it('collapses /en/ into a single 308 redirect directly to / with security headers', () => {
    const response = proxy(new NextRequest('http://localhost:3170/en/'));
    expect(response.status).toBe(308);
    expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/');
    expectSecurityHeaders(response);
  });

  it('canonicalizes trailing slashes and duplicate slashes with 308 and security headers', () => {
    for (const [from, expected] of [
      ['/glossary/', '/glossary'],
      ['/ja/', '/ja'],
      ['/vi/', '/vi'],
      ['/glossary//sub', '/glossary/sub'],
      ['/en/glossary//sub', '/glossary/sub'],
    ] as const) {
      const response = proxy(new NextRequest(`http://localhost:3170${from}`));
      expect(response.status, `status for ${from}`).toBe(308);
      expect(new URL(response.headers.get('location') ?? '').pathname, `location for ${from}`).toBe(
        expected,
      );
      expectSecurityHeaders(response);
    }
  });
});
