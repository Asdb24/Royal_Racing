import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '@/db/client';
import { raceDays, raceSeries, races, venues } from '@/db/schema';
import {
  chunks,
  copyStandPrices,
  loadPricesBySrcDay,
  projectedStartsAtSql,
  upsertTargetRaceDays,
  type DayEntry,
  type DayMeta,
} from './project-days';
import { copyRaceDayAddOns, loadAddOnsBySrcDay } from './project-add-ons';
import { planSeasonTargetDates } from './project-plan';

const SEASON_WRITE_LOCK_KEY = 728391045;

type SourceRace = Awaited<ReturnType<typeof loadSourceRaces>>[number];
type PlannedRace = SourceRace & { targetDate: string; dayKey: string };

async function loadSourceRaces(db: Db, from: number) {
  const anchorSeries = alias(raceSeries, 'anchor_series');
  return db
    .select({
      seriesId: races.seriesId,
      seriesSlug: raceSeries.slug,
      dateRule: raceSeries.dateRule,
      anchorSlug: anchorSeries.slug,
      srcRaceDayId: races.raceDayId,
      startsAt: races.startsAt,
      grade: races.grade,
      localGrade: races.localGrade,
      discipline: races.discipline,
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
    .leftJoin(anchorSeries, eq(raceSeries.anchorSeriesId, anchorSeries.id))
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(
      and(
        eq(races.season, from),
        ne(raceDays.status, 'draft'),
        inArray(venues.status, ['active', 'seasonal']),
      ),
    );
}

function planProjectedDays(
  toCreate: readonly SourceRace[],
  targetDatesBySrcDay: ReadonlyMap<string, string>,
): { planned: PlannedRace[]; dayEntries: DayEntry[] } {
  const dayMeta = new Map<string, DayMeta>();
  const planned = toCreate.map((r) => {
    const targetDate = targetDatesBySrcDay.get(`${r.venueId}|${r.onDate}`)!;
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
      meta.srcStarts.push({ slug: r.seriesSlug, startsAt: r.startsAt });
    }
    meta.srcDayIds.add(r.srcRaceDayId);
    dayMeta.set(key, meta);
    return { ...r, targetDate, dayKey: key };
  });
  return { planned, dayEntries: [...dayMeta.entries()] };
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
          localGrade: r.localGrade,
          discipline: r.discipline,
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

export async function projectSeason(
  db: Db,
  from: number,
  to: number,
): Promise<{ created: number; warnings: string[] }> {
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
    if (sourceRaces.length === 0) return { created: 0, warnings: [] };

    const existingTarget = await tdb
      .select({ seriesId: races.seriesId })
      .from(races)
      .where(eq(races.season, to));
    const existingSeriesIds = new Set(existingTarget.map((r) => r.seriesId));
    const toCreate = sourceRaces.filter((r) => !existingSeriesIds.has(r.seriesId));
    if (toCreate.length === 0) return { created: 0, warnings: [] };

    const targetDatesBySrcDay = planSeasonTargetDates(sourceRaces, to);
    const pricesBySrcDay = await loadPricesBySrcDay(
      tdb,
      [...new Set(toCreate.map((r) => r.srcRaceDayId))],
    );
    const addOnsBySrcDay = await loadAddOnsBySrcDay(
      tdb,
      [...new Set(toCreate.map((r) => r.srcRaceDayId))],
    );
    const { planned, dayEntries } = planProjectedDays(toCreate, targetDatesBySrcDay);
    const warnings: string[] = [];
    const targetDayIdByKey = await upsertTargetRaceDays(tdb, dayEntries, warnings);
    const activeEntries = dayEntries.filter(([key]) => targetDayIdByKey.has(key));
    const activePlanned = planned.filter((r) => targetDayIdByKey.has(r.dayKey));
    await copyStandPrices(tdb, activeEntries, targetDayIdByKey, pricesBySrcDay);
    await copyRaceDayAddOns(tdb, activeEntries, targetDayIdByKey, addOnsBySrcDay);
    const created = await insertProjectedRaces(tdb, activePlanned, targetDayIdByKey, to);
    return { created, warnings };
  });
}
