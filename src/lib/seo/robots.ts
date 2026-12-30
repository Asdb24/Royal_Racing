import type { MetadataRoute } from 'next';
import { localizedPath } from '@/i18n/paths';
import { routing } from '@/i18n/routing';

const DISALLOWED_SECTIONS = [
  '/admin',
  '/gate',
  '/account',
  '/checkout',
  '/orders',
  '/pay',
  '/tickets',
  '/invoices/verify',
  '/sign-in',
  '/sign-up',
  '/verify',
  '/forgot',
  '/reset',
  '/demo',
  '/race-days',
  '/alerts/unsubscribe',
] as const;

export function buildRobotsConfig(siteUrl: string): MetadataRoute.Robots {
  const origin = siteUrl.replace(/\/+$/, '');
  const disallow: string[] = ['/api/'];
  for (const section of DISALLOWED_SECTIONS) {
    for (const locale of routing.locales) {
      disallow.push(localizedPath(locale, section));
    }
  }
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow,
    },
    sitemap: `${origin}/sitemap.xml`,
  };
}
