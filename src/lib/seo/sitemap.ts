import type { MetadataRoute } from 'next';
import { localizedPath } from '@/i18n/paths';
import { routing } from '@/i18n/routing';

const STATIC_PUBLIC_PATHS = [
  '/',
  '/season',
  '/packages',
  '/ballot',
  '/resale',
  '/venues',
  '/horses',
  '/jockeys',
  '/glossary',
  '/accessibility',
  '/help',
] as const;

export interface SitemapInput {
  siteUrl: string;
  venueSlugs: readonly string[];
  horseSlugs: readonly string[];
  jockeySlugs: readonly string[];
}

function buildEntry(origin: string, pathname: string): MetadataRoute.Sitemap[number] {
  const languages: Record<string, string> = {};
  for (const loc of routing.locales) {
    languages[loc] = `${origin}${localizedPath(loc, pathname)}`;
  }
  languages['x-default'] = `${origin}${localizedPath(routing.defaultLocale, pathname)}`;
  return {
    url: `${origin}${localizedPath(routing.defaultLocale, pathname)}`,
    alternates: { languages },
  };
}

function buildLocalizedEntries(origin: string, pathname: string): MetadataRoute.Sitemap {
  const base = buildEntry(origin, pathname);
  return routing.locales.map((loc) => ({
    url: `${origin}${localizedPath(loc, pathname)}`,
    alternates: base.alternates,
  }));
}

export function buildSitemapEntries(input: SitemapInput): MetadataRoute.Sitemap {
  const origin = input.siteUrl.replace(/\/+$/, '');
  const paths: string[] = [
    ...STATIC_PUBLIC_PATHS,
    ...input.venueSlugs.map((slug) => `/venues/${encodeURIComponent(slug)}`),
    ...input.horseSlugs.map((slug) => `/horses/${encodeURIComponent(slug)}`),
    ...input.jockeySlugs.map((slug) => `/jockeys/${encodeURIComponent(slug)}`),
  ];
  return paths.flatMap((pathname) => buildLocalizedEntries(origin, pathname));
}
