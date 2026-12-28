import createMiddleware from 'next-intl/middleware';
import { NextResponse, type NextRequest } from 'next/server';
import { routing } from './i18n/routing';

const intlMiddleware = createMiddleware(routing);

function stripLocalePrefix(pathname: string): string {
  for (const locale of routing.locales) {
    if (pathname === `/${locale}`) return '/';
    if (pathname.startsWith(`/${locale}/`)) {
      return pathname.slice(locale.length + 1);
    }
  }
  return pathname;
}

export default function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (pathname === '/en' || pathname.startsWith('/en/')) {
    const stripped = pathname === '/en' ? '/' : pathname.slice('/en'.length);
    const target = new URL(`${stripped}${search}`, request.url);
    return NextResponse.redirect(target, 308);
  }

  const unprefixedPath = stripLocalePrefix(pathname);
  request.headers.set('x-rr-pathname', unprefixedPath);
  request.headers.set('x-rr-search', search.startsWith('?') ? search.slice(1) : search);

  const response = intlMiddleware(request);
  response.headers.set('x-rr-pathname', unprefixedPath);
  return response;
}

export const config = {
  matcher: '/((?!api|_next|.*\\..*).*)',
};
