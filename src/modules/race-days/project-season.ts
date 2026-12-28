import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, raceSeries, races, venues } from '@/db/schema';
import { projectRaceDate } from './project-date';

const SEASON_WRITE_LOCK_KEY = 728391045;
const BATCH_SIZE = 250;

type SourceRace = Awaited<ReturnType<typeof loadSourceRaces>>[number];
type StandPriceRow = { raceDayId: number; standId: number; venueId: number; priceMinor: number; currency: 'USD' | 'JPY' };
type DayMeta = {
  venueId: number;
  venueSlug: string;
  country: 'US' | 'JP';
  timezone: string;
  targetDate: string;
  srcStarts: Date[];
  srcDayIds: Set<number>;
};
type DayEntry = [string, DayMeta];
type PlannedRace = SourceRace & { targetDate: string; dayKey: string };

function chunks<T>(items: readonly T[], size = BATCH_SIZE): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}

function projectedStartsAtSql(targetDate: string, srcStartsAt: Date, timezone: string) {
  return sql`(${targetDate}::date + (${srcStartsAt.toISOString()}::timestamptz AT TIME ZONE ${timezone})::time) AT TIME ZONE ${timezone}`;
}

async function loadSourceRaces(db: Db, from: number) {
  return db
    .select({
      seriesId: races.seriesId,
      seriesSlug: raceSeries.slug,
      srcRaceDayId: races.raceDayId,
      startsAt: races.startsAt,
      grade: races.grade,
      obstacle: races.obstacle,
      distanceM: races.distanceM,
      surface: races.surface,
      pendingGrade: races.pendingGrade,
      sourceGroup: races.sourceGroup,
      sourceUrl: races.sourceUrl,
      onDate: raceDays.onDate,
      venueId: venues.id,
      venueSlug: venues.slug,
      country: venues.country,
      timezone: venues.timezone,
    })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(eq(races.season, from));
}

function buildDaySlugsMap(sourceRaces: readonly SourceRace[]): Map<number, string[]> {
  const map = new Map<number, string[]>();
  for (const r of sourceRaces) {
    const slugs = map.get(r.srcRaceDayId) ?? [];
    slugs.push(r.seriesSlug);
    map.set(r.srcRaceDayId, slugs);
  }
  return map;
}

async function loadPricesBySrcDay(db: Db, srcDayIds: readonly number[]): Promise<Map<number, StandPriceRow[]>> {
  const pricesBySrcDay = new Map<number, StandPriceRow[]>();
  for (const batch of chunks(srcDayIds)) {
    const srcPrices = await db
      .select({
        raceDayId: raceDayStands.raceDayId,
        standId: raceDayStands.standId,
        venueId: raceDayStands.venueId,
        priceMinor: raceDayStands.priceMinor,
        currency: raceDayStands.currency,
      })
      .from(raceDayStands)
      .where(inArray(raceDayStands.raceDayId, batch));
    for (const p of srcPrices) {
      const list = pricesBySrcDay.get(p.raceDayId) ?? [];
      list.push(p);
      pricesBySrcDay.set(p.raceDayId, list);
    }
  }
  return pricesBySrcDay;
}

function planProjectedDays(
  toCreate: readonly SourceRace[],
  to: number,
  daySlugsBySrcDayId: ReadonlyMap<number, readonly string[]>,
): { planned: PlannedRace[]; dayEntries: DayEntry[] } {
  const dayMeta = new Map<string, DayMeta>();
  const planned = toCreate.map((r) => {
    const targetDate = projectRaceDate(r.onDate, to, {
      country: r.country,
      dayRaceSlugs: daySlugsBySrcDayId.get(r.srcRaceDayId),
    });
    const key = `${r.venueId}|${targetDate}`;
    const meta = dayMeta.get(key) ?? {
      venueId: r.venueId,
      venueSlug: r.venueSlug,
      country: r.country,
      timezone: r.timezone,
      targetDate,
      srcStarts: [],
      srcDayIds: new Set<number>(),
    };
    if (r.startsAt !== null) {
      meta.srcStarts.push(r.startsAt);
    }
    meta.srcDayIds.add(r.srcRaceDayId);
    dayMeta.set(key, meta);
    return { ...r, targetDate, dayKey: key };
  });
  return { planned, dayEntries: [...dayMeta.entries()] };
}

async function insertTargetRaceDays(db: Db, dayEntries: readonly DayEntry[]): Promise<void> {
  for (const batch of chunks(dayEntries)) {
    await db
      .insert(raceDays)
      .values(
        batch.map(([, meta]) => {
          const defaultTime = meta.country === 'JP' ? '10:00' : '11:00';
          const candidates = [
            sql`(${meta.targetDate}::date + ${defaultTime}::time) AT TIME ZONE ${meta.timezone}`,
            ...meta.srcStarts.map((dt) => projectedStartsAtSql(meta.targetDate, dt, meta.timezone)),
          ];
          const firstRaceAt = candidates.length === 1 ? candidates[0]! : sql`LEAST(${sql.join(candidates, sql`, `)})`;
          return {
            slug: `${meta.venueSlug}-${meta.targetDate}`,
            venueId: meta.venueId,
            onDate: meta.targetDate,
            firstRaceAt,
            timeEstimated: true,
            status: 'on_sale' as const,
            dateStatus: 'tentative' as const,
          };
        }),
      )
      .onConflictDoNothing();
  }
}

async function resolveTargetDayIds(db: Db, dayEntries: readonly DayEntry[]): Promise<Map<string, number>> {
  const targetDayIdByKey = new Map<string, number>();
  const targetSlugs = dayEntries.map(([, meta]) => `${meta.venueSlug}-${meta.targetDate}`);
  for (const batch of chunks(targetSlugs)) {
    const rows = await db
      .select({ id: raceDays.id, venueId: raceDays.venueId, onDate: raceDays.onDate })
      .from(raceDays)
      .where(inArray(raceDays.slug, batch));
    for (const row of rows) {
      targetDayIdByKey.set(`${row.venueId}|${row.onDate}`, row.id);
    }
  }
  for (const [key, meta] of dayEntries) {
    if (targetDayIdByKey.get(key) === undefined) {
      const [fallback] = await db
        .select({ id: raceDays.id })
        .from(raceDays)
        .where(and(eq(raceDays.venueId, meta.venueId), eq(raceDays.onDate, meta.targetDate)));
      targetDayIdByKey.set(key, fallback!.id);
    }
  }
  return targetDayIdByKey;
}

async function copyStandPrices(
  db: Db,
  dayEntries: readonly DayEntry[],
  targetDayIdByKey: ReadonlyMap<string, number>,
  pricesBySrcDay: ReadonlyMap<number, readonly StandPriceRow[]>,
): Promise<void> {
  const standValues = dayEntries.flatMap(([key, meta]) => {
    const resolvedDayId = targetDayIdByKey.get(key)!;
    const seen = new Set<number>();
    const rows: StandPriceRow[] = [];
    for (const srcDayId of meta.srcDayIds) {
      for (const p of pricesBySrcDay.get(srcDayId) ?? []) {
        if (!seen.has(p.standId)) {
          seen.add(p.standId);
          rows.push({ raceDayId: resolvedDayId, standId: p.standId, venueId: meta.venueId, priceMinor: p.priceMinor, currency: p.currency });
        }
      }
    }
    return rows;
  });
  for (const batch of chunks(standValues)) {
    await db.insert(raceDayStands).values(batch).onConflictDoNothing();
  }
}

async function insertProjectedRaces(
  db: Db,
  planned: readonly PlannedRace[],
  targetDayIdByKey: ReadonlyMap<string, number>,
  to: number,
): Promise<number> {
  let created = 0;
  for (const batch of chunks(planned)) {
    const inserted = await db
      .insert(races)
      .values(
        batch.map((r) => ({
          seriesId: r.seriesId,
          raceDayId: targetDayIdByKey.get(r.dayKey)!,
          season: to,
          startsAt: r.startsAt === null ? null : projectedStartsAtSql(r.targetDate, r.startsAt, r.timezone),
          dateStatus: 'tentative' as const,
          grade: r.grade,
          obstacle: r.obstacle,
          distanceM: r.distanceM,
          surface: r.surface,
          pendingGrade: r.pendingGrade,
          sourceGroup: r.sourceGroup,
          sourceUrl: r.sourceUrl,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: races.id });
    created += inserted.length;
  }
  return created;
}

export async function projectSeason(db: Db, from: number, to: number): Promise<{ created: number }> {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1900 || to < 1900) {
    throw new Error(`Invalid season years: from=${from}, to=${to}`);
  }
  if (from === to) {
    throw new Error(`Source and target seasons must differ: ${from}`);
  }

  return db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    await tdb.execute(sql`SELECT pg_advisory_xact_lock(${SEASON_WRITE_LOCK_KEY})`);
    const sourceRaces = await loadSourceRaces(tdb, from);
    if (sourceRaces.length === 0) {
      return { created: 0 };
    }

    const daySlugsBySrcDayId = buildDaySlugsMap(sourceRaces);
    const existingTarget = await tdb.select({ seriesId: races.seriesId }).from(races).where(eq(races.season, to));
    const existingSeriesIds = new Set(existingTarget.map((r) => r.seriesId));
    const toCreate = sourceRaces.filter((r) => !existingSeriesIds.has(r.seriesId));
    if (toCreate.length === 0) {
      return { created: 0 };
    }

    const pricesBySrcDay = await loadPricesBySrcDay(tdb, [...new Set(toCreate.map((r) => r.srcRaceDayId))]);
    const { planned, dayEntries } = planProjectedDays(toCreate, to, daySlugsBySrcDayId);
    await insertTargetRaceDays(tdb, dayEntries);
    const targetDayIdByKey = await resolveTargetDayIds(tdb, dayEntries);
    await copyStandPrices(tdb, dayEntries, targetDayIdByKey, pricesBySrcDay);
    const created = await insertProjectedRaces(tdb, planned, targetDayIdByKey, to);
    return { created };
  });
}
