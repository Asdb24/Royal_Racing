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

describe('proxy private noindex headers', () => {
  it('sets noindex and private no-store headers on private commerce routes in all locales', () => {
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
      const response = proxy(new NextRequest(`http://localhost:3150${path}`));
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
