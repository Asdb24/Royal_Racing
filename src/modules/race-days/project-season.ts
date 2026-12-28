import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, races, venues } from '@/db/schema';
import { sameIsoWeekday } from './iso-week';

const SEASON_WRITE_LOCK_KEY = 728391045;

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
    const srcPrices = await tdb
      .select({
        raceDayId: raceDayStands.raceDayId,
        standId: raceDayStands.standId,
        priceMinor: raceDayStands.priceMinor,
        currency: raceDayStands.currency,
      })
      .from(raceDayStands)
      .where(inArray(raceDayStands.raceDayId, srcDayIds));
    const pricesBySrcDay = new Map<number, typeof srcPrices>();
    for (const p of srcPrices) {
      const list = pricesBySrcDay.get(p.raceDayId) ?? [];
      list.push(p);
      pricesBySrcDay.set(p.raceDayId, list);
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

    const targetDayIdByKey = new Map<string, number>();

    for (const [key, meta] of dayMeta) {
      const defaultTime = defaultOpeningTime(meta.country);
      const candidates = [
        sql`(${meta.targetDate}::date + ${defaultTime}::time) AT TIME ZONE ${meta.timezone}`,
        ...meta.srcStarts.map((dt) => projectedStartsAtSql(meta.targetDate, dt, meta.timezone)),
      ];
      const firstRaceAtExpr =
        candidates.length === 1
          ? candidates[0]!
          : sql`LEAST(${sql.join(candidates, sql`, `)})`;

      await tdb
        .insert(raceDays)
        .values({
          slug: `${meta.venueSlug}-${meta.targetDate}`,
          venueId: meta.venueId,
          onDate: meta.targetDate,
          firstRaceAt: firstRaceAtExpr,
          timeEstimated: true,
          status: 'on_sale',
          dateStatus: 'tentative',
        })
        .onConflictDoNothing();

      const [dayRow] = await tdb
        .select({ id: raceDays.id })
        .from(raceDays)
        .where(
          and(eq(raceDays.venueId, meta.venueId), eq(raceDays.onDate, meta.targetDate)),
        );
      const targetDayId = dayRow!.id;
      targetDayIdByKey.set(key, targetDayId);

      // Copy stand prices from source race days (preserving any existing target prices)
      const standValues = [...meta.srcDayIds].flatMap((srcDayId) =>
        (pricesBySrcDay.get(srcDayId) ?? []).map((p) => ({
          raceDayId: targetDayId,
          standId: p.standId,
          priceMinor: p.priceMinor,
          currency: p.currency,
        })),
      );
      if (standValues.length > 0) {
        await tdb.insert(raceDayStands).values(standValues).onConflictDoNothing();
      }
    }

    let created = 0;
    for (const r of planned) {
      const targetDayId = targetDayIdByKey.get(r.dayKey)!;
      const inserted = await tdb
        .insert(races)
        .values({
          seriesId: r.seriesId,
          raceDayId: targetDayId,
          season: to,
          startsAt:
            r.startsAt === null
              ? null
              : projectedStartsAtSql(r.targetDate, r.startsAt, r.timezone),
          dateStatus: 'tentative',
          grade: r.grade,
          obstacle: r.obstacle,
          distanceM: r.distanceM,
          surface: r.surface,
          pendingGrade: r.pendingGrade,
          sourceGroup: r.sourceGroup,
          sourceUrl: r.sourceUrl,
        })
        .onConflictDoNothing()
        .returning({ id: races.id });
      if (inserted.length > 0) {
        created++;
      }
    }

    return { created };
  });
}
