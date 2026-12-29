import { expect, test } from '@playwright/test';

const PATHS = ['/', '/ja', '/vi', '/glossary', '/accessibility', '/help', '/abc', '/missing.html', '/en/foo.png', '/ja/foo.txt', '/apis', '/api/health'] as const;

test('every response includes required security headers and hides internal headers', async ({ request }) => {
  for (const path of PATHS) {
    const res = await request.get(path);
    const headers = res.headers();

    expect(headers['x-powered-by'], `x-powered-by on ${path}`).toBeUndefined();
    expect(headers.link ?? '', `next-intl hreflang Link header on ${path}`).not.toMatch(
      /hreflang|rel="?alternate"?/i,
    );
    expect(headers['x-rr-pathname'], `x-rr-pathname on ${path}`).toBeUndefined();
    expect(headers['x-rr-search'], `x-rr-search on ${path}`).toBeUndefined();
    expect(headers['x-rr-locale'], `x-rr-locale on ${path}`).toBeUndefined();
    expect(headers['x-nonce'], `x-nonce on ${path}`).toBeUndefined();

    const csp = headers['content-security-policy'] ?? '';
    expect(csp, `CSP on ${path}`).toContain("frame-ancestors 'none'");
    expect(csp, `CSP on ${path}`).toContain("base-uri 'self'");
    expect(csp, `CSP on ${path}`).toContain("form-action 'self'");
    expect(csp, `CSP on ${path}`).toContain("object-src 'none'");
    if (path !== '/api/health') {
      expect(csp, `CSP nonce on ${path}`).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    }

    expect(headers['x-content-type-options'], `nosniff on ${path}`).toBe('nosniff');
    expect(headers['x-frame-options'], `x-frame-options on ${path}`).toBe('DENY');
    expect(headers['cross-origin-opener-policy'], `coop on ${path}`).toBe('same-origin');
    expect(headers['cross-origin-resource-policy'], `corp on ${path}`).toBe('same-origin');
    expect(headers['referrer-policy'], `referrer-policy on ${path}`).toBe(
      'strict-origin-when-cross-origin',
    );
    expect(headers['permissions-policy'], `permissions-policy on ${path}`).toBe(
      'camera=(), microphone=(), geolocation=()',
    );
  }
});

test('generates unique nonces per request and blocks open redirects on /en//', async ({ request, baseURL }) => {
  const origin = baseURL ?? 'http://127.0.0.1:3100';
  const r1 = await request.get('/');
  const r2 = await request.get('/');
  const n1 = r1.headers()['content-security-policy']?.match(/'nonce-([^']+)'/)?.[1];
  const n2 = r2.headers()['content-security-policy']?.match(/'nonce-([^']+)'/)?.[1];
  expect(n1).toBeTruthy();
  expect(n2).toBeTruthy();
  expect(n1).not.toBe(n2);

  for (const evil of ['/en//evil.com', '/en/\\evil.com', '/en///evil.com/x', '/en/..//evil.com', '/EN/glossary'] as const) {
    const res = await request.get(evil, { maxRedirects: 0 });
    expect(res.status(), `status for ${evil}`).toBe(308);
    const location = res.headers().location ?? '';
    const resolved = new URL(location, origin);
    expect(resolved.origin, `redirect origin for ${evil}`).toBe(new URL(origin).origin);
    expect(res.headers()['x-rr-pathname']).toBeUndefined();
    expect(res.headers()['x-rr-search']).toBeUndefined();
    expect(res.headers()['x-rr-locale']).toBeUndefined();
    expect(res.headers()['x-nonce']).toBeUndefined();
  }
});

test('308 redirect from /en/glossary also carries security headers and hides internal headers', async ({ request }) => {
  const res = await request.get('/en/glossary', { maxRedirects: 0 });
  expect(res.status()).toBe(308);
  const headers = res.headers();
  expect(headers['x-powered-by']).toBeUndefined();
  expect(headers['x-rr-pathname']).toBeUndefined();
  expect(headers['x-rr-search']).toBeUndefined();
  expect(headers['x-rr-locale']).toBeUndefined();
  expect(headers['x-nonce']).toBeUndefined();
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['x-content-type-options']).toBe('nosniff');
});

test('/en/ is a single 308 hop, trailing slashes redirect with headers, and /en/%ZZ returns 400', async ({ request, baseURL }) => {
  const origin = baseURL ?? 'http://127.0.0.1:3100';
  for (const [from, to] of [
    ['/en/', '/'],
    ['/glossary/', '/glossary'],
    ['/ja/', '/ja'],
    ['/vi/', '/vi'],
  ] as const) {
    const res = await request.get(from, { maxRedirects: 0 });
    expect(res.status(), `status for ${from}`).toBe(308);
    expect(new URL(res.headers().location ?? '', origin).pathname, `location for ${from}`).toBe(to);
    expect(res.headers()['content-security-policy'], `CSP on ${from}`).toContain("frame-ancestors 'none'");
    expect(res.headers()['x-content-type-options'], `nosniff on ${from}`).toBe('nosniff');
    expect(res.headers()['referrer-policy'], `referrer-policy on ${from}`).toBe('strict-origin-when-cross-origin');
    expect(res.headers()['permissions-policy'], `permissions-policy on ${from}`).toBe(
      'camera=(), microphone=(), geolocation=()',
    );
  }

  for (const bad of ['/en/%ZZ', '/en/%E0%A4%A'] as const) {
    const res = await request.get(bad, { maxRedirects: 0 });
    expect(res.status(), `status for ${bad}`).toBe(400);
    expect(res.headers()['content-security-policy'], `CSP on ${bad}`).toContain("frame-ancestors 'none'");
    expect(res.headers()['x-content-type-options'], `nosniff on ${bad}`).toBe('nosniff');
  }
});

test('pages run with zero CSP violation events in Chromium', async ({ page }) => {
  const violations: string[] = [];
  await page.addInitScript(() => {
    window.addEventListener('securitypolicyviolation', (event) => {
      const win = window as unknown as { __rrCspViolations?: string[] };
      win.__rrCspViolations = win.__rrCspViolations ?? [];
      win.__rrCspViolations.push(`${event.violatedDirective}: ${event.blockedURI}`);
    });
  });

  for (const path of ['/', '/ja', '/vi', '/glossary', '/accessibility', '/help', '/abc'] as const) {
    await page.goto(path);
    await page.waitForLoadState('domcontentloaded');
    const pageViolations = await page.evaluate(
      () => (window as unknown as { __rrCspViolations?: string[] }).__rrCspViolations ?? [],
    );
    violations.push(...pageViolations.map((v) => `${path}: ${v}`));
  }

  expect(violations).toEqual([]);
});
