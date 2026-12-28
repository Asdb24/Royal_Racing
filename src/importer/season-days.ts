import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands } from '@/db/schema';
import { resolveRaceDayDateStatus, type DateStatus } from '@/modules/race-days';
import { chunks, defaultOpeningTime, sqlLocalTimestamp } from './batch';
import type { LoadedSeasonFile } from './types';
import type { DEFAULT_STANDS, StandRecord, VenueRecord } from './venues';

const DEMO_PRICES: Record<
  'US' | 'JP',
  { currency: 'USD' | 'JPY'; prices: Record<(typeof DEFAULT_STANDS)[number]['code'], number> }
> = {
  US: {
    currency: 'USD',
    prices: { bend: 4500, main: 12000, finish: 28000, standing: 2500 },
  },
  JP: {
    currency: 'JPY',
    prices: { bend: 4000, main: 12000, finish: 30000, standing: 2000 },
  },
};

export interface ExistingRaceForDayAgg {
  seriesSlug: string;
  season: number;
  venueSlug: string;
  onDate: string;
  dateStatus: 'confirmed' | 'tentative';
  startsAt: Date | null;
}

export interface RaceDayAggregate {
  venueId: number;
  venueSlug: string;
  country: 'US' | 'JP';
  timezone: string;
  onDate: string;
  dateStatuses: DateStatus[];
  earliestIncomingStartLocal: string | null;
  earliestExistingStartsAt: Date | null;
}

export function aggregateRaceDays(
  seasonFiles: readonly LoadedSeasonFile[],
  existingRaces: readonly ExistingRaceForDayAgg[],
  venueBySlug: ReadonlyMap<string, VenueRecord>,
  targetDayKeys: ReadonlySet<string>,
): Map<string, RaceDayAggregate> {
  const dayAgg = new Map<string, RaceDayAggregate>();
  if (targetDayKeys.size === 0) {
    return dayAgg;
  }

  const incomingRaceKeys = new Set<string>();
  for (const sf of seasonFiles) {
    for (const { data: r } of sf.rows) {
      incomingRaceKeys.add(`${r.slug}|${sf.season}`);
      const key = `${r.venue_slug}|${r.on_date}`;
      if (!targetDayKeys.has(key)) continue;

      const v = venueBySlug.get(r.venue_slug)!;
      const agg = dayAgg.get(key) ?? {
        venueId: v.id,
        venueSlug: v.slug,
        country: v.country,
        timezone: v.timezone,
        onDate: r.on_date,
        dateStatuses: [],
        earliestIncomingStartLocal: null,
        earliestExistingStartsAt: null,
      };
      agg.dateStatuses.push(r.date_status);
      if (
        r.start_local !== null &&
        (agg.earliestIncomingStartLocal === null || r.start_local < agg.earliestIncomingStartLocal)
      ) {
        agg.earliestIncomingStartLocal = r.start_local;
      }
      dayAgg.set(key, agg);
    }
  }

  for (const er of existingRaces) {
    if (incomingRaceKeys.has(`${er.seriesSlug}|${er.season}`)) continue;
    const key = `${er.venueSlug}|${er.onDate}`;
    const agg = dayAgg.get(key);
    if (!agg) continue;
    agg.dateStatuses.push(er.dateStatus);
    if (
      er.startsAt !== null &&
      (agg.earliestExistingStartsAt === null ||
        er.startsAt.getTime() < agg.earliestExistingStartsAt.getTime())
    ) {
      agg.earliestExistingStartsAt = er.startsAt;
    }
  }

  return dayAgg;
}

function buildRaceDayValues(agg: RaceDayAggregate) {
  const defaultTime = defaultOpeningTime(agg.country);
  const candidates = [sqlLocalTimestamp(agg.onDate, defaultTime, agg.timezone)];
  if (agg.earliestIncomingStartLocal !== null) {
    candidates.push(sqlLocalTimestamp(agg.onDate, agg.earliestIncomingStartLocal, agg.timezone));
  }
  if (agg.earliestExistingStartsAt !== null) {
    candidates.push(sql`${agg.earliestExistingStartsAt.toISOString()}::timestamptz`);
  }
  const firstRaceAtExpr =
    candidates.length === 1 ? candidates[0]! : sql`LEAST(${sql.join(candidates, sql`, `)})`;
  return {
    slug: `${agg.venueSlug}-${agg.onDate}`,
    venueId: agg.venueId,
    onDate: agg.onDate,
    firstRaceAt: firstRaceAtExpr,
    timeEstimated: true,
    status: 'on_sale' as const,
    dateStatus: resolveRaceDayDateStatus(agg.dateStatuses),
  };
}

async function fillMissingRaceDayIds(
  tx: Db,
  dayEntries: readonly [string, RaceDayAggregate][],
  raceDayIdByKey: Map<string, number>,
  venueSlugById: ReadonlyMap<number, string>,
): Promise<void> {
  const missingSlugs = dayEntries
    .filter(([key]) => !raceDayIdByKey.has(key))
    .map(([, agg]) => `${agg.venueSlug}-${agg.onDate}`);

  for (const batch of chunks(missingSlugs)) {
    const rows = await tx
      .select({ id: raceDays.id, venueId: raceDays.venueId, onDate: raceDays.onDate })
      .from(raceDays)
      .where(inArray(raceDays.slug, batch));
    for (const row of rows) {
      const slug = venueSlugById.get(row.venueId)!;
      raceDayIdByKey.set(`${slug}|${row.onDate}`, row.id);
    }
  }

  for (const [key, agg] of dayEntries) {
    if (raceDayIdByKey.has(key)) continue;
    const [fallback] = await tx
      .select({ id: raceDays.id })
      .from(raceDays)
      .where(and(eq(raceDays.venueId, agg.venueId), eq(raceDays.onDate, agg.onDate)));
    if (fallback) {
      raceDayIdByKey.set(key, fallback.id);
    }
  }
}

export async function upsertRaceDays(
  tx: Db,
  dayAgg: ReadonlyMap<string, RaceDayAggregate>,
  knownDayIdsByKey: ReadonlyMap<string, number>,
  lockedPastKeys?: ReadonlySet<string>,
): Promise<Map<string, number>> {
  const raceDayIdByKey = new Map(knownDayIdsByKey);
  if (dayAgg.size === 0) {
    return raceDayIdByKey;
  }

  const venueSlugById = new Map<number, string>();
  const dayEntries = [...dayAgg.entries()];
  const normalEntries: [string, RaceDayAggregate][] = [];
  const lockedEntries: [string, RaceDayAggregate][] = [];
  for (const entry of dayEntries) {
    venueSlugById.set(entry[1].venueId, entry[1].venueSlug);
    if (lockedPastKeys?.has(entry[0])) lockedEntries.push(entry);
    else normalEntries.push(entry);
  }

  const recordReturned = (rows: Array<{ id: number; venueId: number; onDate: string }>) => {
    for (const row of rows) raceDayIdByKey.set(`${venueSlugById.get(row.venueId)!}|${row.onDate}`, row.id);
  };

  for (const batch of chunks(normalEntries)) {
    recordReturned(
      await tx
        .insert(raceDays)
        .values(batch.map(([, agg]) => buildRaceDayValues(agg)))
        .onConflictDoUpdate({
          target: [raceDays.venueId, raceDays.onDate],
          set: {
            firstRaceAt: sql`CASE WHEN ${raceDays.timeEstimated} AND ${raceDays.status} <> 'finished' THEN excluded.first_race_at ELSE ${raceDays.firstRaceAt} END`,
            dateStatus: sql`excluded.date_status`,
          },
          setWhere: sql`(${raceDays.timeEstimated} AND ${raceDays.status} <> 'finished' AND ${raceDays.firstRaceAt} IS DISTINCT FROM excluded.first_race_at) OR ${raceDays.dateStatus} IS DISTINCT FROM excluded.date_status`,
        })
        .returning({ id: raceDays.id, venueId: raceDays.venueId, onDate: raceDays.onDate }),
    );
  }

  for (const batch of chunks(lockedEntries)) {
    recordReturned(
      await tx
        .insert(raceDays)
        .values(batch.map(([, agg]) => buildRaceDayValues(agg)))
        .onConflictDoUpdate({
          target: [raceDays.venueId, raceDays.onDate],
          set: { dateStatus: sql`excluded.date_status` },
          setWhere: sql`${raceDays.dateStatus} IS DISTINCT FROM excluded.date_status`,
        })
        .returning({ id: raceDays.id, venueId: raceDays.venueId, onDate: raceDays.onDate }),
    );
  }

  await fillMissingRaceDayIds(tx, dayEntries, raceDayIdByKey, venueSlugById);
  return raceDayIdByKey;
}

export async function seedRaceDayStands(
  tx: Db,
  dayKeys: ReadonlySet<string>,
  venueBySlug: ReadonlyMap<string, VenueRecord>,
  raceDayIdByKey: ReadonlyMap<string, number>,
  standsByVenueId: ReadonlyMap<number, readonly StandRecord[]>,
): Promise<void> {
  if (dayKeys.size === 0) return;

  const values: Array<{
    raceDayId: number;
    standId: number;
    priceMinor: number;
    currency: 'USD' | 'JPY';
  }> = [];

  for (const key of dayKeys) {
    const sep = key.indexOf('|');
    const venueSlug = key.slice(0, sep);
    const venue = venueBySlug.get(venueSlug)!;
    const dayId = raceDayIdByKey.get(key)!;
    const venueStands = standsByVenueId.get(venue.id) ?? [];
    const pricing = DEMO_PRICES[venue.country];
    for (const stand of venueStands) {
      values.push({
        raceDayId: dayId,
        standId: stand.id,
        priceMinor: pricing.prices[stand.code],
        currency: pricing.currency,
      });
    }
  }

  for (const batch of chunks(values)) {
    await tx.insert(raceDayStands).values(batch).onConflictDoNothing();
  }
}


