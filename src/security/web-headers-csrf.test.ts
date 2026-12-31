import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { safeNext } from '@/modules/identity';
import proxy from '@/proxy';
import { checkSameOrigin } from '@/security/check-origin';
import { buildSecurityHeaders } from '@/security/headers';

const SITE_URL = 'https://royal-racing.example';

function req(url: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(url, { headers });
}

describe('proxy private section headers', () => {
  it('sets private no-store and noindex on known private routes', async () => {
    for (const path of ['/admin', '/ja/admin', '/account', '/gate', '/checkout/abc', '/orders/abc']) {
      const res = await proxy(req(`${SITE_URL}${path}`));
      expect(res.headers.get('X-Robots-Tag'), path).toBe('noindex, nofollow');
      expect(res.headers.get('Cache-Control'), path).toBe('private, no-store, must-revalidate');
    }
  });

  it('sets noindex and private no-store on encoded /%61dmin and /admin/ canonical redirect', async () => {
    const encoded = await proxy(req(`${SITE_URL}/%61dmin`));
    expect(encoded.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(encoded.headers.get('Cache-Control')).toBe('private, no-store, must-revalidate');

    const upper = await proxy(req(`${SITE_URL}/JA/admin`));
    expect(upper.status).toBe(308);
    expect(upper.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  });

  it('checks /ballot for private Cache-Control and X-Robots-Tag (renders user entries & order codes)', async () => {
    const res = await proxy(req(`${SITE_URL}/ballot`));
    expect(res.headers.get('Cache-Control')).toBe('private, no-store, must-revalidate');
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  });

  it('checks /resale and /resale/1 for private Cache-Control (and X-Robots-Tag on /resale/1 only)', async () => {
    for (const path of ['/resale', '/ja/resale']) {
      const res = await proxy(req(`${SITE_URL}${path}`));
      expect(res.headers.get('Cache-Control'), path).toBe('private, no-store, must-revalidate');
    }
    const detail = await proxy(req(`${SITE_URL}/resale/1`));
    expect(detail.headers.get('Cache-Control')).toBe('private, no-store, must-revalidate');
    expect(detail.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  });

  it('checks /packages and /packages/test-bundle for private Cache-Control (and X-Robots-Tag on [slug] only)', async () => {
    const listRes = await proxy(req(`${SITE_URL}/packages`));
    expect(listRes.headers.get('Cache-Control')).toBe('private, no-store, must-revalidate');
    const detailRes = await proxy(req(`${SITE_URL}/packages/test-bundle`));
    expect(detailRes.headers.get('Cache-Control')).toBe('private, no-store, must-revalidate');
    expect(detailRes.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  });

  it('checks /ballot/1/proof for X-Robots-Tag matching generateMetadata noindex', async () => {
    const res = await proxy(req(`${SITE_URL}/ballot/1/proof`));
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  });
});

describe('proxy header stripping and path canonicalization', () => {
  it('strips spoofed internal headers on API requests', async () => {
    const res = await proxy(
      req(`${SITE_URL}/api/health`, {
        'x-nonce': 'evil-nonce',
        'x-rr-locale': 'ja',
        'x-rr-pathname': '/admin',
        'x-rr-search': 'secret=1',
        'x-next-intl-locale': 'vi',
      }),
    );
    expect(res.headers.get('x-rr-pathname')).toBeNull();
    expect(res.headers.get('x-nonce')).toBeNull();
    expect(res.headers.get('x-middleware-request-x-nonce')).toBeNull();
    expect(res.headers.get('x-middleware-request-x-rr-locale')).toBeNull();
    expect(res.headers.get('x-middleware-request-x-rr-pathname')).toBeNull();
    expect(res.headers.get('x-middleware-request-x-next-intl-locale')).toBeNull();
  });

  it('refuses malformed percent encoding with 400', async () => {
    const res = await proxy(req(`${SITE_URL}/%E0%A4%A`));
    expect(res.status).toBe(400);
  });

  it('never redirects off-origin on adversarial paths', async () => {
    const cases = ['//evil.com', '/en//evil.com', '/%5cevil.com', '/en/%2f/evil.com', '/en/https://evil.com'];
    for (const path of cases) {
      const res = await proxy(req(`${SITE_URL}${path}`));
      const loc = res.headers.get('location');
      if (loc) {
        expect(new URL(loc, SITE_URL).origin, path).toBe(SITE_URL);
      }
    }
  });
});

describe('security headers baseline', () => {
  it('emits hardened CSP, XFO, XCTO, COOP, CORP, Referrer-Policy, Permissions-Policy, and HSTS in prod HTTPS', () => {
    const entries = buildSecurityHeaders({ nonce: 'abc123', isDev: false, isHttps: true, allowCamera: false });
    const map = new Map(entries.map((h) => [h.key, h.value]));
    expect(map.get('X-Frame-Options')).toBe('DENY');
    expect(map.get('X-Content-Type-Options')).toBe('nosniff');
    expect(map.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
    expect(map.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    expect(map.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(map.get('Permissions-Policy')).toBe('camera=(), microphone=(), geolocation=()');
    expect(map.get('Strict-Transport-Security')).toBe('max-age=63072000');
    expect(map.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
    expect(map.get('Content-Security-Policy')).toContain("object-src 'none'");
    expect(map.get('Content-Security-Policy')).toContain("form-action 'self'");
    expect(map.get('Content-Security-Policy')).toContain("'nonce-abc123'");
  });
});

describe('checkSameOrigin CSRF hardening', () => {
  it('accepts exact SITE_URL origin and rejects forged/spoofed origins', () => {
    const makePost = (origin?: string) =>
      new Request(`${SITE_URL}/api/resale`, {
        method: 'POST',
        headers: origin !== undefined ? { origin } : {},
      });

    expect(checkSameOrigin(makePost(SITE_URL), SITE_URL)).toBe(true);
    expect(checkSameOrigin(makePost('https://royal-racing.example/'), SITE_URL)).toBe(true);
    expect(checkSameOrigin(makePost(undefined), SITE_URL)).toBe(false);
    expect(checkSameOrigin(makePost('null'), SITE_URL)).toBe(false);
    expect(checkSameOrigin(makePost(''), SITE_URL)).toBe(false);
    expect(checkSameOrigin(makePost('http://royal-racing.example'), SITE_URL)).toBe(false);
    expect(checkSameOrigin(makePost('https://royal-racing.example:8443'), SITE_URL)).toBe(false);
    expect(checkSameOrigin(makePost('https://royal-racing.example.evil.com'), SITE_URL)).toBe(false);
    expect(checkSameOrigin(makePost('https://evil-royal-racing.example'), SITE_URL)).toBe(false);
    expect(checkSameOrigin(makePost('https://sub.royal-racing.example'), SITE_URL)).toBe(false);
  });
});

describe('safeNext open-redirect fuzzing', () => {
  it('blocks classic and encoded open-redirect payloads', () => {
    const vectors = [
      '//evil.com',
      '///evil.com',
      '/\\evil.com',
      '/%2f/evil.com',
      '/%5cevil.com',
      '/%252f/evil.com',
      'https://evil.com',
      'http://evil.com',
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      '\t//evil.com',
      '\n//evil.com',
      ' //evil.com',
      '/foo%0d%0aSet-Cookie:a=b',
      '／/evil.com',
      '＼evil.com',
      'https:evil.com',
      '//user:pass@evil.com',
    ];
    for (const v of vectors) {
      expect(safeNext(v), v).toBe('/');
    }
  });
});
