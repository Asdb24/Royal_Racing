import { and, asc, desc, eq, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { escapeLikePattern } from '@/db/like';
import { normalizeSearchText } from '@/db/text';
import {
  horseJockeys,
  horseTitles,
  horses,
  jockeys,
  venueEventHorses,
  venueEvents,
  venues,
} from '@/db/schema';

export async function listHorses(
  db: Db,
  opts: { country?: 'US' | 'JP'; legend?: boolean; q?: string; sort?: 'name' | 'wins' | 'year' } = {},
) {
  const conditions: SQL[] = [];
  if (opts.country) {
    conditions.push(eq(horses.country, opts.country));
  }
  if (opts.legend !== undefined) {
    conditions.push(eq(horses.legend, opts.legend));
  }
  const q = opts.q === undefined ? '' : normalizeSearchText(opts.q);
  if (q.length > 0) {
    const pattern = `%${escapeLikePattern(q)}%`;
    conditions.push(
      or(
        sql`${horses.name} ILIKE ${pattern} ESCAPE '\\'`,
        sql`coalesce(${horses.nameJa}, '') ILIKE ${pattern} ESCAPE '\\'`,
      )!,
    );
  }

  const orderBy =
    opts.sort === 'wins'
      ? [desc(horses.wins), asc(horses.name), asc(horses.slug)]
      : opts.sort === 'year'
        ? [desc(horses.foaledYear), asc(horses.name), asc(horses.slug)]
        : [asc(horses.name), asc(horses.slug)];

  return db
    .select()
    .from(horses)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(...orderBy);
}

async function loadHorseEvents(db: Db, horseId: number) {
  return db
    .select({
      id: venueEvents.id,
      venueSlug: venues.slug,
      venueNameEn: venues.nameEn,
      venueNameJa: venues.nameJa,
      year: venueEvents.year,
      onDate: venueEvents.onDate,
      kind: venueEvents.kind,
      titleEn: venueEvents.titleEn,
      titleJa: venueEvents.titleJa,
      titleVi: venueEvents.titleVi,
      summaryEn: venueEvents.summaryEn,
      summaryJa: venueEvents.summaryJa,
      summaryVi: venueEvents.summaryVi,
      bodyEn: venueEvents.bodyEn,
      bodyJa: venueEvents.bodyJa,
      bodyVi: venueEvents.bodyVi,
      featured: venueEvents.featured,
      sourceUrl: venueEvents.sourceUrl,
    })
    .from(venueEventHorses)
    .innerJoin(venueEvents, eq(venueEventHorses.eventId, venueEvents.id))
    .innerJoin(venues, eq(venueEvents.venueId, venues.id))
    .where(eq(venueEventHorses.horseId, horseId))
    .orderBy(
      asc(venueEvents.year),
      sql`${venueEvents.onDate} ASC NULLS LAST`,
      asc(venueEvents.id),
    );
}

export async function getHorse(db: Db, slug: string) {
  const [horse] = await db.select().from(horses).where(eq(horses.slug, slug));
  if (!horse) {
    return null;
  }

  const titles = await db
    .select({
      titleEn: horseTitles.titleEn,
      titleJa: horseTitles.titleJa,
      titleVi: horseTitles.titleVi,
      year: horseTitles.year,
    })
    .from(horseTitles)
    .where(eq(horseTitles.horseId, horse.id))
    .orderBy(asc(horseTitles.year), asc(horseTitles.titleEn));

  const linkedJockeys = await db
    .select({
      slug: jockeys.slug,
      name: jockeys.name,
      nameJa: jockeys.nameJa,
      country: jockeys.country,
    })
    .from(horseJockeys)
    .innerJoin(jockeys, eq(horseJockeys.jockeyId, jockeys.id))
    .where(eq(horseJockeys.horseId, horse.id))
    .orderBy(asc(jockeys.name), asc(jockeys.slug));

  const events = await loadHorseEvents(db, horse.id);

  return {
    ...horse,
    titles,
    jockeys: linkedJockeys,
    events,
  };
}
