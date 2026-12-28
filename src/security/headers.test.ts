import { expect, it } from 'vitest';
import { buildCspHeader, buildSecurityHeaders } from '@/security/headers';

it('builds strict CSP with nonce and without unsafe-inline scripts in production', () => {
  const csp = buildCspHeader({ nonce: 'abc123==', isDev: false });
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("script-src 'self' 'nonce-abc123==' 'strict-dynamic'");
  expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  expect(csp).not.toMatch(/script-src[^;]*'unsafe-eval'/);
  expect(csp).toContain("object-src 'none'");
  expect(csp).toContain("base-uri 'self'");
  expect(csp).toContain("form-action 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).not.toContain('upgrade-insecure-requests');
});

it('allows unsafe-eval only in development mode', () => {
  const csp = buildCspHeader({ nonce: 'devnonce', isDev: true });
  expect(csp).toContain("'unsafe-eval'");
  expect(csp).toContain("'nonce-devnonce'");
});

it('builds static fallback CSP without unsafe-inline scripts when no nonce is given', () => {
  const csp = buildCspHeader({ isDev: false });
  expect(csp).toContain("script-src 'self'");
  expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  expect(csp).toContain("frame-ancestors 'none'");
});

it('returns all required security headers', () => {
  const headers = buildSecurityHeaders({ nonce: 'n1', isDev: false });
  const byKey = new Map(headers.map((entry) => [entry.key, entry.value]));

  expect(byKey.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
  expect(byKey.get('X-Content-Type-Options')).toBe('nosniff');
  expect(byKey.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
  expect(byKey.get('Permissions-Policy')).toBe(
    'camera=(), microphone=(), geolocation=()',
  );
  expect(byKey.get('X-Frame-Options')).toBe('DENY');
  expect(byKey.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
  expect(byKey.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
  expect(byKey.get('Strict-Transport-Security')).toBeUndefined();
});

it('sets Strict-Transport-Security only in production over HTTPS', () => {
  const prodHttps = new Map(
    buildSecurityHeaders({ isDev: false, isHttps: true }).map((entry) => [entry.key, entry.value]),
  );
  expect(prodHttps.get('Strict-Transport-Security')).toBe('max-age=63072000');

  const devHttps = new Map(
    buildSecurityHeaders({ isDev: true, isHttps: true }).map((entry) => [entry.key, entry.value]),
  );
  expect(devHttps.get('Strict-Transport-Security')).toBeUndefined();

  const prodHttp = new Map(
    buildSecurityHeaders({ isDev: false, isHttps: false }).map((entry) => [entry.key, entry.value]),
  );
  expect(prodHttp.get('Strict-Transport-Security')).toBeUndefined();
});

it('allows camera only for same origin when allowCamera is explicitly enabled', () => {
  const headers = buildSecurityHeaders({ nonce: 'n2', isDev: false, allowCamera: true });
  const byKey = new Map(headers.map((entry) => [entry.key, entry.value]));

  expect(byKey.get('Permissions-Policy')).toBe(
    'camera=(self), microphone=(), geolocation=()',
  );
  expect(byKey.get('Content-Security-Policy')).not.toContain("'unsafe-eval'");
  expect(byKey.get('Content-Security-Policy')).not.toContain('wasm');
});
