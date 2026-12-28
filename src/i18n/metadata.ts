import type { Metadata } from 'next';
import { routing, type Locale } from '@/i18n/routing';

export const SITE_ORIGIN = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';

export function localizedPath(locale: Locale, pathname: string): string {
  const normalized = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const clean = normalized === '/' ? '/' : normalized.replace(/\/+$/, '');
  if (locale === routing.defaultLocale) {
    return clean;
  }
  return clean === '/' ? `/${locale}` : `/${locale}${clean}`;
}

export function buildPageMetadata({
  locale,
  pathname,
  title,
  description,
}: {
  locale: Locale;
  pathname: string;
  title: string;
  description: string;
}): Metadata {
  const enPath = localizedPath('en', pathname);
  const jaPath = localizedPath('ja', pathname);
  const viPath = localizedPath('vi', pathname);
  const canonical = localizedPath(locale, pathname);

  return {
    metadataBase: new URL(SITE_ORIGIN),
    title,
    description,
    alternates: {
      canonical,
      languages: {
        en: enPath,
        ja: jaPath,
        vi: viPath,
        'x-default': enPath,
      },
    },
  };
}
