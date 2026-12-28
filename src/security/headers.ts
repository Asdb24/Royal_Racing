export interface HeaderEntry {
  key: string;
  value: string;
}

export interface SecurityHeaderOptions {
  nonce?: string;
  isDev?: boolean;
  allowCamera?: boolean;
  isHttps?: boolean;
}

const PERMISSIONS_POLICY_VALUE = 'camera=(), microphone=(), geolocation=()';

const PERMISSIONS_POLICY_GATE_VALUE = 'camera=(self), microphone=(), geolocation=()';

const REFERRER_POLICY_VALUE = 'strict-origin-when-cross-origin';

const HSTS_VALUE = 'max-age=63072000';

export function buildCspHeader({ nonce, isDev = false }: SecurityHeaderOptions = {}): string {
  const scriptSources = ["'self'"];
  if (nonce) {
    scriptSources.push(`'nonce-${nonce}'`, "'strict-dynamic'");
  }
  if (isDev) {
    scriptSources.push("'unsafe-eval'");
  }

  return [
    "default-src 'self'",
    `script-src ${scriptSources.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function buildSecurityHeaders(options: SecurityHeaderOptions = {}): HeaderEntry[] {
  const isDev = options.isDev ?? false;
  const isHttps = options.isHttps ?? (process.env.SITE_URL?.startsWith('https://') ?? false);
  const headers: HeaderEntry[] = [
    { key: 'Content-Security-Policy', value: buildCspHeader(options) },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
    { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
    { key: 'Referrer-Policy', value: REFERRER_POLICY_VALUE },
    {
      key: 'Permissions-Policy',
      value: options.allowCamera ? PERMISSIONS_POLICY_GATE_VALUE : PERMISSIONS_POLICY_VALUE,
    },
  ];
  if (!isDev && isHttps) {
    headers.push({ key: 'Strict-Transport-Security', value: HSTS_VALUE });
  }
  return headers;
}
