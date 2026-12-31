import createMiddleware from 'next-intl/middleware';
import { NextResponse, type NextRequest } from 'next/server';
import { normalizePath } from './i18n/paths';
import { routing, type Locale } from './i18n/routing';
import { entityExistsForPath } from './lib/entity-exists';
import { getRequestId } from './lib/logger';
import { buildCspHeader, buildSecurityHeaders } from './security/headers';

const intlMiddleware = createMiddleware(routing);

const INTERNAL_REQUEST_HEADERS = [
  'x-nonce',
  'x-rr-locale',
  'x-rr-pathname',
  'x-rr-search',
  'x-next-intl-locale',
] as const;

/** `/JA/venues` -> `/ja/venues`; null when the prefix is absent or already right. */
function lowercaseLocalePrefix(pathname: string): string | null {
  const prefix = pathname.split('/', 2)[1] ?? '';
  const locale = routing.locales.find((item) => item.toLowerCase() === prefix.toLowerCase());
  if (!locale || locale === prefix) return null;
  return `/${locale}${pathname.slice(prefix.length + 1)}`;
}

function stripLocalePrefix(pathname: string): string {
  const lower = pathname.toLowerCase();
  for (const locale of routing.locales) {
    const prefix = `/${locale.toLowerCase()}`;
    if (lower === prefix) return '/';
    if (lower.startsWith(`${prefix}/`)) {
      return normalizePath(pathname.slice(prefix.length));
    }
  }
  return normalizePath(pathname);
}

function resolveLocaleFromPath(pathname: string): Locale {
  const lower = pathname.toLowerCase();
  for (const locale of routing.locales) {
    if (locale === routing.defaultLocale) continue;
    const prefix = `/${locale.toLowerCase()}`;
    if (lower === prefix || lower.startsWith(`${prefix}/`)) {
      return locale;
    }
  }
  return routing.defaultLocale;
}

const PRIVATE_SECTIONS = [
  '/admin',
  '/gate',
  '/account',
  '/sign-in',
  '/sign-up',
  '/verify',
  '/forgot',
  '/reset',
  '/race-days',
  '/checkout',
  '/orders',
  '/pay',
  '/tickets',
  '/alerts/unsubscribe',
  '/invoices/verify',
  '/demo',
] as const;

const NO_STORE_SECTIONS = [...PRIVATE_SECTIONS, '/resale', '/packages'] as const;
const NOINDEX_SECTIONS = [...PRIVATE_SECTIONS, '/ballot'] as const;
const NOINDEX_SUBPATH_SECTIONS = ['/resale', '/packages'] as const;

function decodeNormalizedPath(pathname: string): string {
  try {
    return normalizePath(decodeURIComponent(pathname));
  } catch {
    return normalizePath(pathname);
  }
}

function isInSection(normalizedPath: string | undefined, section: string): boolean {
  if (!normalizedPath) return false;
  const decoded = decodeNormalizedPath(normalizedPath);
  return decoded === section || decoded.startsWith(`${section}/`);
}

function isInSubpath(normalizedPath: string | undefined, section: string): boolean {
  if (!normalizedPath) return false;
  const decoded = decodeNormalizedPath(normalizedPath);
  return decoded.startsWith(`${section}/`);
}

function isBallotProofPath(normalizedPath: string | undefined): boolean {
  if (!normalizedPath) return false;
  const once = decodeNormalizedPath(normalizedPath);
  const twice = decodeNormalizedPath(once);
  return /^\/ballot\/[^/]+\/proof\/?$/.test(once) && /^\/ballot\/[^/]+\/proof\/?$/.test(twice);
}

function applySecurityHeaders(
  response: NextResponse,
  nonce?: string,
  normalizedPath?: string,
  requestId?: string,
): NextResponse {
  const isDev = process.env.NODE_ENV === 'development';
  const isHttps = process.env.SITE_URL?.trim().toLowerCase().startsWith('https://') ?? false;
  const allowCamera = isInSection(normalizedPath, '/gate');
  for (const { key, value } of buildSecurityHeaders({ nonce, isDev, isHttps, allowCamera })) {
    response.headers.set(key, value);
  }
  if (isDev || !isHttps) {
    response.headers.delete('Strict-Transport-Security');
  }
  if (requestId) {
    response.headers.set('x-request-id', requestId);
  }
  const shouldNoIndex =
    NOINDEX_SECTIONS.some((section) => isInSection(normalizedPath, section)) ||
    NOINDEX_SUBPATH_SECTIONS.some((section) => isInSubpath(normalizedPath, section));
  const shouldNoStore =
    NO_STORE_SECTIONS.some((section) => isInSection(normalizedPath, section)) ||
    (isInSection(normalizedPath, '/ballot') && !isBallotProofPath(normalizedPath));
  if (shouldNoIndex) {
    response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  }
  if (shouldNoStore) {
    response.headers.set('Cache-Control', 'private, no-store, must-revalidate');
  }
  if (
    isInSection(normalizedPath, '/tickets/transfer') ||
    isInSection(normalizedPath, '/alerts/unsubscribe') ||
    isInSection(normalizedPath, '/account/waitlist')
  ) {
    // Not 'no-referrer': browsers then send 'Origin: null' with a plain form, and its button is refused.
    response.headers.set('Referrer-Policy', 'same-origin');
  }
  response.headers.delete('x-rr-pathname');
  response.headers.delete('x-rr-search');
  response.headers.delete('x-rr-locale');
  response.headers.delete('x-nonce');
  return response;
}

function hasMalformedPercentEncoding(pathname: string): boolean {
  try {
    decodeURIComponent(pathname);
    return false;
  } catch {
    return true;
  }
}

function safeRedirect(
  request: NextRequest,
  targetPath: string,
  nonce: string,
  requestId: string,
): NextResponse {
  const target = new URL(`${targetPath}${request.nextUrl.search}`, request.nextUrl.origin);
  if (target.origin !== request.nextUrl.origin) {
    return applySecurityHeaders(
      NextResponse.redirect(new URL('/', request.nextUrl.origin), 308),
      nonce,
      undefined,
      requestId,
    );
  }
  return applySecurityHeaders(
    NextResponse.redirect(target, 308),
    nonce,
    stripLocalePrefix(targetPath),
    requestId,
  );
}

function refuseMalformedPath(nonce: string, requestId: string): NextResponse {
  const response = new NextResponse('Bad Request', {
    status: 400,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
  return applySecurityHeaders(response, nonce, undefined, requestId);
}

function passApiRequest(request: NextRequest, nonce: string, requestId: string): NextResponse {
  const headers = new Headers(request.headers);
  for (const name of INTERNAL_REQUEST_HEADERS) headers.delete(name);
  headers.set('x-request-id', requestId);
  return applySecurityHeaders(NextResponse.next({ request: { headers } }), nonce, undefined, requestId);
}

export default async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const requestId = getRequestId(request.headers);

  if (hasMalformedPercentEncoding(pathname)) {
    return refuseMalformedPath(nonce, requestId);
  }

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    return passApiRequest(request, nonce, requestId);
  }

  const defaultPrefix = `/${routing.defaultLocale.toLowerCase()}`;
  let canonicalPath = normalizePath(pathname);
  for (let i = 0; i < 4; i += 1) {
    const lower = canonicalPath.toLowerCase();
    const next =
      lower === defaultPrefix || lower.startsWith(`${defaultPrefix}/`)
        ? normalizePath(lower === defaultPrefix ? '/' : canonicalPath.slice(defaultPrefix.length))
        : normalizePath(lowercaseLocalePrefix(canonicalPath) ?? canonicalPath);
    if (next === canonicalPath) break;
    canonicalPath = next;
  }
  if (pathname !== canonicalPath) {
    return safeRedirect(request, canonicalPath, nonce, requestId);
  }

  const isDev = process.env.NODE_ENV === 'development';
  const strippedPathname = stripLocalePrefix(pathname);
  request.headers.delete('x-next-intl-locale');
  request.headers.set('Content-Security-Policy', buildCspHeader({ nonce, isDev }));
  request.headers.set('x-request-id', requestId);
  request.headers.set('x-rr-pathname', strippedPathname);
  request.headers.set('x-rr-search', search.startsWith('?') ? search.slice(1) : search);
  request.headers.set('x-rr-locale', resolveLocaleFromPath(pathname));
  request.headers.set('x-nonce', nonce);

  if (!(await entityExistsForPath(strippedPathname))) {
    return applySecurityHeaders(
      NextResponse.rewrite(new URL('/__rr/not-found', request.url), {
        request: { headers: request.headers },
      }),
      nonce,
      strippedPathname,
      requestId,
    );
  }

  const response = intlMiddleware(request);
  const isRedirect = response.status >= 300 && response.status < 400;
  if (!isRedirect && !response.headers.get('x-middleware-override-headers')) {
    return applySecurityHeaders(
      NextResponse.next({ request: { headers: request.headers } }),
      nonce,
      strippedPathname,
      requestId,
    );
  }
  return applySecurityHeaders(response, nonce, strippedPathname, requestId);
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon\\.ico|sitemap\\.xml|robots\\.txt|opengraph-image|twitter-image).*)',
  ],
};
