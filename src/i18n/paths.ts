import { routing, type Locale } from '@/i18n/routing';

export function normalizePath(raw: string): string {
  const sanitized = raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\\/g, '/');
  const collapsed = `/${sanitized.replace(/^\/+/, '').replace(/\/{2,}/g, '/')}`
    .replace(/\?/g, '%3F')
    .replace(/#/g, '%23');
  const resolved = new URL(collapsed, 'http://localhost');
  const normalized = `/${resolved.pathname.replace(/^\/+/, '').replace(/\/{2,}/g, '/')}`;
  return normalized === '/' ? '/' : normalized.replace(/\/+$/, '');
}

export function localizedPath(locale: Locale, pathname: string): string {
  const clean = normalizePath(pathname);
  if (locale === routing.defaultLocale) {
    return clean;
  }
  return clean === '/' ? `/${locale}` : `/${locale}${clean}`;
}

/** Like `localizedPath`, for an address that carries a query or hash. */
export function localizedHref(locale: Locale, href: string): string {
  const hashAt = href.indexOf('#');
  const withoutHash = hashAt < 0 ? href : href.slice(0, hashAt);
  const hash = hashAt < 0 ? '' : href.slice(hashAt);
  const queryAt = withoutHash.indexOf('?');
  const pathname = queryAt < 0 ? withoutHash : withoutHash.slice(0, queryAt);
  const query = queryAt < 0 ? '' : withoutHash.slice(queryAt + 1);
  const base = query ? `${localizedPath(locale, pathname)}?${query}` : localizedPath(locale, pathname);
  return `${base}${hash}`;
}
