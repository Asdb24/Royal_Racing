import { and, eq, ne, sql } from 'drizzle-orm';
import { db } from '@/db/client';
import { horses, jockeys, raceDays, venues } from '@/db/schema';
import { normalizeSlug } from './cache-keys';
import {
  entityExistsGeneration,
  readEntityExists,
  rememberEntityExists,
} from './entity-exists-cache';

const QUERY_BUDGET_MS = 1_500;
const PAUSE_AFTER_FAILURE_MS = 5_000;
/** Half the connection pool, so invented addresses never starve the pages themselves. */
export const MAX_RUNNING_QUERIES = 5;

let pausedUntil = 0;
let runningQueries = 0;
const pending = new Map<string, Promise<boolean>>();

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

/** Counts a query until PostgreSQL answers, also when nobody waits for the answer any more. */
function countedQuery(section: EntitySection, slug: string): Promise<boolean> {
  runningQueries += 1;
  return queryEntityExists(section, slug).finally(() => {
    runningQueries -= 1;
  });
}

async function withinBudget<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`no answer within ${QUERY_BUDGET_MS} ms`)),
      QUERY_BUDGET_MS,
    );
  });
  try {
    return await Promise.race([work, budget]);
  } finally {
    clearTimeout(timer);
  }
}

async function lookUp(section: EntitySection, slug: string, key: string): Promise<boolean> {
  const generation = entityExistsGeneration();
  try {
    const exists = await withinBudget(countedQuery(section, slug));
    rememberEntityExists(key, exists, generation);
    return exists;
  } catch (error) {
    // Fail open so a database outage reaches error.tsx instead of a fake 404,
    // and stop asking for a moment so an outage is not made slower by us.
    pausedUntil = Date.now() + PAUSE_AFTER_FAILURE_MS;
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[entity-exists] fail-open for ${key}: ${message}`);
    return true;
  }
}

export async function entityExistsForPath(strippedPathname: string): Promise<boolean> {
  const route = parseEntityRoute(strippedPathname);
  if (!route) return true;

  const slug = decodeValidSlug(route.rawSlug);
  if (!slug) return false;

  if (!process.env.DATABASE_URL) {
    return true;
  }

  const key = `${route.section}/${slug}`;
  const cached = readEntityExists(key);
  if (cached !== undefined) return cached;
  if (Date.now() < pausedUntil) return true;

  // A request made after the catalogue changed must not wait for a query from before.
  const pendingKey = `${entityExistsGeneration()}:${key}`;
  let lookup = pending.get(pendingKey);
  if (!lookup) {
    if (runningQueries >= MAX_RUNNING_QUERIES) return true;
    lookup = lookUp(route.section, slug, key).finally(() => pending.delete(pendingKey));
    pending.set(pendingKey, lookup);
  }
  return lookup;
}
