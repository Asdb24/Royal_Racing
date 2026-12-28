import { and, asc, eq, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { escapeLikePattern } from '@/db/like';
import { normalizeSearchText } from '@/db/text';
import { horseJockeys, horses, jockeys } from '@/db/schema';

export async function listJockeys(
  db: Db,
  opts: { country?: 'US' | 'JP'; q?: string } = {},
) {
  const conditions: SQL[] = [];
  if (opts.country) {
    conditions.push(eq(jockeys.country, opts.country));
  }
  const q = opts.q === undefined ? '' : normalizeSearchText(opts.q);
  if (q.length > 0) {
    const pattern = `%${escapeLikePattern(q)}%`;
    conditions.push(
      or(
        sql`${jockeys.name} ILIKE ${pattern} ESCAPE '\\'`,
        sql`coalesce(${jockeys.nameJa}, '') ILIKE ${pattern} ESCAPE '\\'`,
      )!,
    );
  }

  return db
    .select()
    .from(jockeys)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(asc(jockeys.name), asc(jockeys.slug));
}

export async function getJockey(db: Db, slug: string) {
  const [jockey] = await db.select().from(jockeys).where(eq(jockeys.slug, slug));
  if (!jockey) {
    return null;
  }

  const linkedHorses = await db
    .select({
      slug: horses.slug,
      name: horses.name,
      nameJa: horses.nameJa,
      country: horses.country,
      foaledYear: horses.foaledYear,
      starts: horses.starts,
      wins: horses.wins,
      recordAsOf: horses.recordAsOf,
      legend: horses.legend,
      silkPattern: horses.silkPattern,
      silkColorA: horses.silkColorA,
      silkColorB: horses.silkColorB,
    })
    .from(horseJockeys)
    .innerJoin(horses, eq(horseJockeys.horseId, horses.id))
    .where(eq(horseJockeys.jockeyId, jockey.id))
    .orderBy(asc(horses.name), asc(horses.slug));

  return {
    ...jockey,
    horses: linkedHorses,
  };
}
