import { and, eq, ne, sql } from 'drizzle-orm';
import { db } from '@/db/client';
import { horses, jockeys, raceDays, venues } from '@/db/schema';
import { normalizeSlug } from './cache-keys';

type EntitySection = 'venues' | 'horses' | 'jockeys' | 'race-days';

function parseEntityRoute(
  strippedPathname: string,
): { section: EntitySection; rawSlug: string } | null {
  const segments = strippedPathname.split('/').filter(Boolean);
  if (segments.length !== 2) return null;
  const [section, rawSlug] = segments;
  if (
    !rawSlug ||
    (section !== 'venues' &&
      section !== 'horses' &&
      section !== 'jockeys' &&
      section !== 'race-days')
  ) {
    return null;
  }
  return { section, rawSlug };
}

function decodeValidSlug(rawSlug: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawSlug);
  } catch {
    return null;
  }
  if (decoded.includes('\u0000')) {
    return null;
  }
  return normalizeSlug(decoded);
}

async function queryEntityExists(section: EntitySection, slug: string): Promise<boolean> {
  const database = db();
  if (section === 'venues') {
    const rows = await database
      .select({ ok: sql<number>`1` })
      .from(venues)
      .where(eq(venues.slug, slug))
      .limit(1);
    return rows.length > 0;
  }
  if (section === 'horses') {
    const rows = await database
      .select({ ok: sql<number>`1` })
      .from(horses)
      .where(eq(horses.slug, slug))
      .limit(1);
    return rows.length > 0;
  }
  if (section === 'jockeys') {
    const rows = await database
      .select({ ok: sql<number>`1` })
      .from(jockeys)
      .where(eq(jockeys.slug, slug))
      .limit(1);
    return rows.length > 0;
  }
  const rows = await database
    .select({ ok: sql<number>`1` })
    .from(raceDays)
    .where(and(eq(raceDays.slug, slug), ne(raceDays.status, 'draft')))
    .limit(1);
  return rows.length > 0;
}

export async function entityExistsForPath(strippedPathname: string): Promise<boolean> {
  const route = parseEntityRoute(strippedPathname);
  if (!route) return true;

  const slug = decodeValidSlug(route.rawSlug);
  if (!slug) return false;

  if (!process.env.DATABASE_URL) {
    return true;
  }

  try {
    return await queryEntityExists(route.section, slug);
  } catch (error) {
    // Fail open intentionally so database outages reach error.tsx instead of returning a fake 404.
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[entity-exists] fail-open for ${route.section}/${slug}: ${message}`);
    return true;
  }
}
