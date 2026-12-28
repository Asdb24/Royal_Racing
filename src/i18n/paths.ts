import { routing, type Locale } from '@/i18n/routing';

export function localizedPath(locale: Locale, pathname: string): string {
  const sanitized = pathname
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\\/g, '/');
  const collapsed = `/${sanitized.replace(/^\/+/, '').replace(/\/{2,}/g, '/')}`;
  const resolved = new URL(collapsed, 'http://localhost');
  const normalized = `/${resolved.pathname.replace(/^\/+/, '').replace(/\/{2,}/g, '/')}`;
  const clean = normalized === '/' ? '/' : normalized.replace(/\/+$/, '');
  if (locale === routing.defaultLocale) {
    return clean;
  }
  return clean === '/' ? `/${locale}` : `/${locale}${clean}`;
}
