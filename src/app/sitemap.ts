import type { MetadataRoute } from 'next';
import { asc } from 'drizzle-orm';
import { db } from '@/db/client';
import { horses, jockeys, venues } from '@/db/schema';
import { env } from '@/env';
import { buildSitemapEntries } from '@/lib/seo/sitemap';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const database = db();
  const [venueRows, horseRows, jockeyRows] = await Promise.all([
    database.select({ slug: venues.slug }).from(venues).orderBy(asc(venues.slug)),
    database.select({ slug: horses.slug }).from(horses).orderBy(asc(horses.slug)),
    database.select({ slug: jockeys.slug }).from(jockeys).orderBy(asc(jockeys.slug)),
  ]);
  return buildSitemapEntries({
    siteUrl: env().SITE_URL,
    venueSlugs: venueRows.map((r) => r.slug),
    horseSlugs: horseRows.map((r) => r.slug),
    jockeySlugs: jockeyRows.map((r) => r.slug),
  });
}
