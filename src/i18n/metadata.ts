import type { Metadata } from 'next';
import { env } from '@/env';
import { localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';

export { localizedPath };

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
      canonical: localizedPath(locale, pathname),
      languages,
    },
  };
}
