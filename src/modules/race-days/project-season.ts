import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, races, venues } from '@/db/schema';
import { sameIsoWeekday } from './iso-week';

const SEASON_WRITE_LOCK_KEY = 728391045;
const BATCH_SIZE = 250;

function chunks<T>(items: readonly T[], size = BATCH_SIZE): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}

function defaultOpeningTime(country: 'US' | 'JP'): string {
  return country === 'JP' ? '10:00' : '11:00';
}

function projectedStartsAtSql(targetDate: string, srcStartsAt: Date, timezone: string) {
  return sql`(${targetDate}::date + (${srcStartsAt.toISOString()}::timestamptz AT TIME ZONE ${timezone})::time) AT TIME ZONE ${timezone}`;
}

export async function projectSeason(
  db: Db,
  from: number,
  to: number,
): Promise<{ created: number }> {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1900 || to < 1900) {
    throw new Error(`Invalid season years: from=${from}, to=${to}`);
  }
  if (from === to) {
    throw new Error(`Source and target seasons must differ: ${from}`);
  }

  return db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    await tdb.execute(sql`SELECT pg_advisory_xact_lock(${SEASON_WRITE_LOCK_KEY})`);

    const sourceRaces = await tdb
      .select({
        seriesId: races.seriesId,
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
      .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
      .innerJoin(venues, eq(raceDays.venueId, venues.id))
      .where(eq(races.season, from));

    if (sourceRaces.length === 0) {
      return { created: 0 };
    }

    const existingTarget = await tdb
      .select({ seriesId: races.seriesId })
      .from(races)
      .where(eq(races.season, to));
    const existingSeriesIds = new Set(existingTarget.map((r) => r.seriesId));

    const toCreate = sourceRaces.filter((r) => !existingSeriesIds.has(r.seriesId));
    if (toCreate.length === 0) {
      return { created: 0 };
    }

    const srcDayIds = [...new Set(toCreate.map((r) => r.srcRaceDayId))];
    const pricesBySrcDay = new Map<
      number,
      Array<{
        raceDayId: number;
        standId: number;
        priceMinor: number;
        currency: 'USD' | 'JPY';
      }>
    >();
    for (const batch of chunks(srcDayIds)) {
      const srcPrices = await tdb
        .select({
          raceDayId: raceDayStands.raceDayId,
          standId: raceDayStands.standId,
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

    // Group projected races by target (venueId, targetDate) to compute earliest start time
    const dayMeta = new Map<
      string,
      {
        venueId: number;
        venueSlug: string;
        country: 'US' | 'JP';
        timezone: string;
        targetDate: string;
        srcStarts: Date[];
        srcDayIds: Set<number>;
      }
    >();

    const planned = toCreate.map((r) => {
      const targetDate = sameIsoWeekday(r.onDate, to);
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
      if (r.startsAt !== null) meta.srcStarts.push(r.startsAt);
      meta.srcDayIds.add(r.srcRaceDayId);
      dayMeta.set(key, meta);
      return { ...r, targetDate, dayKey: key };
    });

    const dayEntries = [...dayMeta.entries()];

    // Batched race_days insert
    for (const batch of chunks(dayEntries)) {
      await tdb
        .insert(raceDays)
        .values(
          batch.map(([, meta]) => {
            const defaultTime = defaultOpeningTime(meta.country);
            const candidates = [
              sql`(${meta.targetDate}::date + ${defaultTime}::time) AT TIME ZONE ${meta.timezone}`,
              ...meta.srcStarts.map((dt) => projectedStartsAtSql(meta.targetDate, dt, meta.timezone)),
            ];
            const firstRaceAtExpr =
              candidates.length === 1
                ? candidates[0]!
                : sql`LEAST(${sql.join(candidates, sql`, `)})`;
            return {
              slug: `${meta.venueSlug}-${meta.targetDate}`,
              venueId: meta.venueId,
              onDate: meta.targetDate,
              firstRaceAt: firstRaceAtExpr,
              timeEstimated: true,
              status: 'on_sale' as const,
              dateStatus: 'tentative' as const,
            };
          }),
        )
        .onConflictDoNothing();
    }

    // Batched SELECT for target race_day IDs
    const targetDayIdByKey = new Map<string, number>();
    const targetSlugs = dayEntries.map(([, meta]) => `${meta.venueSlug}-${meta.targetDate}`);
    for (const batch of chunks(targetSlugs)) {
      const rows = await tdb
        .select({ id: raceDays.id, venueId: raceDays.venueId, onDate: raceDays.onDate })
        .from(raceDays)
        .where(inArray(raceDays.slug, batch));
      for (const row of rows) {
        targetDayIdByKey.set(`${row.venueId}|${row.onDate}`, row.id);
      }
    }

    // Batched copy of stand prices (preserving any existing target prices)
    const standValues: Array<{
      raceDayId: number;
      standId: number;
      priceMinor: number;
      currency: 'USD' | 'JPY';
    }> = [];
    for (const [key, meta] of dayEntries) {
      const targetDayId = targetDayIdByKey.get(key);
      if (targetDayId === undefined) {
        const [fallback] = await tdb
          .select({ id: raceDays.id })
          .from(raceDays)
          .where(and(eq(raceDays.venueId, meta.venueId), eq(raceDays.onDate, meta.targetDate)));
        targetDayIdByKey.set(key, fallback!.id);
      }
      const resolvedDayId = targetDayIdByKey.get(key)!;
      const seenStandIds = new Set<number>();
      for (const srcDayId of meta.srcDayIds) {
        for (const p of pricesBySrcDay.get(srcDayId) ?? []) {
          if (seenStandIds.has(p.standId)) continue;
          seenStandIds.add(p.standId);
          standValues.push({
            raceDayId: resolvedDayId,
            standId: p.standId,
            priceMinor: p.priceMinor,
            currency: p.currency,
          });
        }
      }
    }
    for (const batch of chunks(standValues)) {
      await tdb.insert(raceDayStands).values(batch).onConflictDoNothing();
    }

    // Batched races insert
    let created = 0;
    for (const batch of chunks(planned)) {
      const inserted = await tdb
        .insert(races)
        .values(
          batch.map((r) => ({
            seriesId: r.seriesId,
            raceDayId: targetDayIdByKey.get(r.dayKey)!,
            season: to,
            startsAt:
              r.startsAt === null
                ? null
                : projectedStartsAtSql(r.targetDate, r.startsAt, r.timezone),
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

    return { created };
  });
}
