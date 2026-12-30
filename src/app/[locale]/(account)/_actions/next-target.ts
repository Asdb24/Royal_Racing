import { localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';
import { safeNext } from '@/modules/identity';

const AUTH_LOOP_PATHS = new Set([
  '/sign-in',
  '/sign-up',
  '/verify',
  '/forgot',
  '/reset',
]);

export function stripLocale(pathname: string): string {
  const lower = pathname.toLowerCase();
  for (const loc of routing.locales) {
    const prefix = `/${loc.toLowerCase()}`;
    if (lower === prefix) return '/';
    if (lower.startsWith(`${prefix}/`)) return pathname.slice(prefix.length) || '/';
  }
  return pathname || '/';
}

function isAuthOrApiPath(target: string): boolean {
  const endIdx = target.search(/[?#]/);
  const rawPathname = endIdx === -1 ? target : target.slice(0, endIdx);
  const stripped = stripLocale(rawPathname).replace(/\/+$/, '') || '/';
  if (stripped === '/api' || stripped.startsWith('/api/')) return true;
  return AUTH_LOOP_PATHS.has(stripped);
}

export function resolvePostAuthPath(rawNext: unknown, locale: Locale): string {
  if (rawNext === '/') {
    return '/';
  }
  const safe = safeNext(rawNext);
  if (safe === '/' || isAuthOrApiPath(safe)) {
    return localizedPath(locale, '/');
  }
  return safe;
}

export function buildVerifyCallbackUrl(locale: Locale, rawNext: unknown): string {
  const target = resolvePostAuthPath(rawNext, locale);
  return `${localizedPath(locale, '/verify')}?done=1&next=${encodeURIComponent(target)}`;
}

export function buildSignInRedirect(
  locale: Locale,
  nextPath: string,
  reason?: 'session-expired',
): string {
  const params = new URLSearchParams();
  if (reason) params.set('reason', reason);
  params.set('next', safeNext(nextPath));
  return `${localizedPath(locale, '/sign-in')}?${params.toString()}`;
}
