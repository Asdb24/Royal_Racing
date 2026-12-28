import { and, asc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { escapeLikePattern } from '@/db/like';
import { normalizeSearchText } from '@/db/text';
import { horseJockeys, horses, jockeys } from '@/db/schema';

export interface JockeyLinkedHorse {
  slug: string;
  name: string;
  nameJa: string | null;
  country: 'US' | 'JP';
  foaledYear: number;
  starts: number;
  wins: number;
  recordAsOf: string | null;
  legend: boolean;
  silkPattern: (typeof horses.$inferSelect)['silkPattern'];
  silkColorA: string;
  silkColorB: string;
}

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

export async function listJockeyHorsesByIds(
  db: Db,
  jockeyIds: readonly number[],
): Promise<Record<number, JockeyLinkedHorse[]>> {
  const uniqueIds = [...new Set(jockeyIds)];
  if (uniqueIds.length === 0) return {};

  const linked = await db
    .select({
      jockeyId: horseJockeys.jockeyId,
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
    .where(inArray(horseJockeys.jockeyId, uniqueIds))
    .orderBy(asc(horses.name), asc(horses.slug));

  const byId: Record<number, JockeyLinkedHorse[]> = {};
  for (const row of linked) {
    const { jockeyId, ...horse } = row;
    (byId[jockeyId] ??= []).push(horse);
  }
  return byId;
}

export async function listJockeysWithHorses(
  db: Db,
  opts: { country?: 'US' | 'JP'; q?: string } = {},
) {
  const rows = await listJockeys(db, opts);
  if (rows.length === 0) return [];
  const horsesById = await listJockeyHorsesByIds(db, rows.map((row) => row.id));
  return rows.map((row) => ({ ...row, horses: horsesById[row.id] ?? [] }));
}

export async function getJockey(db: Db, slug: string) {
  const [jockey] = await db.select().from(jockeys).where(eq(jockeys.slug, slug));
  if (!jockey) {
    return null;
  }

  const horsesById = await listJockeyHorsesByIds(db, [jockey.id]);
  return {
    ...jockey,
    horses: horsesById[jockey.id] ?? [],
  };
}
