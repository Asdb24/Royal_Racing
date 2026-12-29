import createMiddleware from 'next-intl/middleware';
import { NextResponse, type NextRequest } from 'next/server';
import { normalizePath } from './i18n/paths';
import { routing, type Locale } from './i18n/routing';
import { buildCspHeader, buildSecurityHeaders } from './security/headers';

const intlMiddleware = createMiddleware(routing);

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

function isPrivateNoIndexPath(normalizedPath?: string): boolean {
  if (!normalizedPath) return false;
  return (
    normalizedPath === '/admin' ||
    normalizedPath.startsWith('/admin/') ||
    normalizedPath === '/account' ||
    normalizedPath.startsWith('/account/') ||
    normalizedPath === '/sign-in' ||
    normalizedPath.startsWith('/sign-in/') ||
    normalizedPath === '/sign-up' ||
    normalizedPath.startsWith('/sign-up/') ||
    normalizedPath === '/verify' ||
    normalizedPath.startsWith('/verify/') ||
    normalizedPath === '/forgot' ||
    normalizedPath.startsWith('/forgot/') ||
    normalizedPath === '/reset' ||
    normalizedPath.startsWith('/reset/') ||
    normalizedPath === '/race-days' ||
    normalizedPath.startsWith('/race-days/') ||
    normalizedPath === '/checkout' ||
    normalizedPath.startsWith('/checkout/') ||
    normalizedPath === '/orders' ||
    normalizedPath.startsWith('/orders/') ||
    normalizedPath === '/pay' ||
    normalizedPath.startsWith('/pay/') ||
    normalizedPath === '/tickets' ||
    normalizedPath.startsWith('/tickets/') ||
    normalizedPath === '/invoices/verify' ||
    normalizedPath.startsWith('/invoices/verify/')
  );
}

function applySecurityHeaders(
  response: NextResponse,
  nonce?: string,
  normalizedPath?: string,
): NextResponse {
  const headers = buildSecurityHeaders({
    nonce,
    isDev: process.env.NODE_ENV === 'development',
  });
  for (const { key, value } of headers) {
    response.headers.set(key, value);
  }
  if (isPrivateNoIndexPath(normalizedPath)) {
    response.headers.set('X-Robots-Tag', 'noindex, nofollow');
    response.headers.set('Cache-Control', 'private, no-store, must-revalidate');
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

function safeRedirect(request: NextRequest, targetPath: string, nonce: string): NextResponse {
  const target = new URL(`${targetPath}${request.nextUrl.search}`, request.nextUrl.origin);
  if (target.origin !== request.nextUrl.origin) {
    return applySecurityHeaders(
      NextResponse.redirect(new URL('/', request.nextUrl.origin), 308),
      nonce,
    );
  }
  return applySecurityHeaders(NextResponse.redirect(target, 308), nonce);
}

export default function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');

  if (hasMalformedPercentEncoding(pathname)) {
    return applySecurityHeaders(
      new NextResponse('Bad Request', {
        status: 400,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      }),
      nonce,
    );
  }

  const defaultPrefix = `/${routing.defaultLocale.toLowerCase()}`;
  const lowerPath = pathname.toLowerCase();
  if (lowerPath === defaultPrefix || lowerPath.startsWith(`${defaultPrefix}/`)) {
    const stripped = normalizePath(
      lowerPath === defaultPrefix ? '/' : pathname.slice(defaultPrefix.length),
    );
    return safeRedirect(request, stripped, nonce);
  }

  const canonicalPath = normalizePath(pathname);
  if (pathname !== canonicalPath) {
    return safeRedirect(request, canonicalPath, nonce);
  }

  const isDev = process.env.NODE_ENV === 'development';
  const strippedPathname = stripLocalePrefix(pathname);
  request.headers.set('Content-Security-Policy', buildCspHeader({ nonce, isDev }));
  request.headers.set('x-rr-pathname', strippedPathname);
  request.headers.set('x-rr-search', search.startsWith('?') ? search.slice(1) : search);
  request.headers.set('x-rr-locale', resolveLocaleFromPath(pathname));
  request.headers.set('x-nonce', nonce);

  const response = intlMiddleware(request);
  const isRedirect = response.status >= 300 && response.status < 400;
  if (!isRedirect && !response.headers.get('x-middleware-override-headers')) {
    return applySecurityHeaders(
      NextResponse.next({ request: { headers: request.headers } }),
      nonce,
      strippedPathname,
    );
  }
  return applySecurityHeaders(response, nonce, strippedPathname);
}

export const config = {
  matcher: ['/((?!api(?:/|$)|_next/static|_next/image|favicon\\.ico).*)'],
};
