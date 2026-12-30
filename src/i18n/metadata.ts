import type { Metadata } from 'next';
import { env } from '@/env';
import { localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';

const OG_LOCALE_MAP: Record<Locale, string> = {
  en: 'en_US',
  ja: 'ja_JP',
  vi: 'vi_VN',
};

export function buildPageMetadata({
  locale,
  pathname,
  title,
  description,
  siteUrl,
}: {
  locale: Locale;
  pathname: string;
  title: string;
  description: string;
  siteUrl?: string;
}): Metadata {
  const origin = (siteUrl ?? env().SITE_URL).replace(/\/+$/, '');
  const canonical = localizedPath(locale, pathname);
  const languages: Record<string, string> = {};
  for (const loc of routing.locales) {
    languages[loc] = localizedPath(loc, pathname);
  }
  languages['x-default'] = localizedPath(routing.defaultLocale, pathname);

  return {
    metadataBase: new URL(origin),
    title,
    description,
    alternates: {
      canonical,
      languages,
    },
    openGraph: {
      title,
      description,
      url: canonical,
      siteName: 'Royal Racing',
      locale: OG_LOCALE_MAP[locale],
      type: 'website',
      images: [{ url: '/opengraph-image', width: 1200, height: 630, alt: 'Royal Racing' }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: ['/opengraph-image'],
    },
  };
}
