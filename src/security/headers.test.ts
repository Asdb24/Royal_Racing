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
