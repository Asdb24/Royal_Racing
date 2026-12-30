import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays } from '@/db/schema';
import { DEFAULT_RACE_DAY_STATUS } from '@/lib/baseline-defaults';
import { loadDefaultRefundPolicy, resolveRaceDayDateStatus, type DateStatus } from '@/modules/race-days';
import type { RefundPolicy } from '@/modules/tickets';
import { chunks, defaultOpeningTime, sqlLocalTimestamp } from './batch';
import {
  processRaceDayImportAlerts,
  type RaceDayAfterRow,
  type RaceDayAlertSnapshot,
} from './season-days-alerts';
import type { LoadedSeasonFile } from './types';
import type { VenueRecord } from './venues';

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

function buildRaceDayValues(agg: RaceDayAggregate, refundPolicy: RefundPolicy) {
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
    status: DEFAULT_RACE_DAY_STATUS,
    dateStatus: resolveRaceDayDateStatus(agg.dateStatuses),
    refundPolicy,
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

async function lockAndSortRaceDayEntries(
  tx: Db,
  dayEntries: readonly [string, RaceDayAggregate][],
  knownDayIdsByKey: ReadonlyMap<string, number>,
): Promise<{
  sorted: [string, RaceDayAggregate][];
  beforeById: Map<number, RaceDayAlertSnapshot>;
}> {
  const existingIds = [
    ...new Set(
      dayEntries
        .map(([key]) => knownDayIdsByKey.get(key))
        .filter((id): id is number => id !== undefined),
    ),
  ].sort((a, b) => a - b);
  const beforeById = new Map<number, RaceDayAlertSnapshot>();
  if (existingIds.length > 0) {
    // One upfront ordered lock for all known race days avoids cross-batch lock inversion.
    const rows = await tx
      .select({
        id: raceDays.id,
        venueId: raceDays.venueId,
        onDate: raceDays.onDate,
        status: raceDays.status,
        dateStatus: raceDays.dateStatus,
        firstRaceAt: raceDays.firstRaceAt,
        version: raceDays.version,
      })
      .from(raceDays)
      .where(inArray(raceDays.id, existingIds))
      .orderBy(asc(raceDays.id))
      .for('update');
    for (const r of rows) {
      beforeById.set(r.id, { id: r.id, venueId: r.venueId, onDate: r.onDate, status: r.status, dateStatus: r.dateStatus, firstRaceAt: r.firstRaceAt, version: r.version });
    }
  }
  const sorted = [...dayEntries].sort(([keyA, aggA], [keyB, aggB]) => {
    const idA = knownDayIdsByKey.get(keyA) ?? Number.MAX_SAFE_INTEGER;
    const idB = knownDayIdsByKey.get(keyB) ?? Number.MAX_SAFE_INTEGER;
    if (idA !== idB) return idA - idB;
    if (aggA.venueId !== aggB.venueId) return aggA.venueId - aggB.venueId;
    return aggA.onDate.localeCompare(aggB.onDate);
  });
  return { sorted, beforeById };
}

const DAY_RETURNING = {
  id: raceDays.id, venueId: raceDays.venueId, onDate: raceDays.onDate,
  status: raceDays.status, dateStatus: raceDays.dateStatus, firstRaceAt: raceDays.firstRaceAt, version: raceDays.version,
};

async function runDayUpsertBatches(
  tx: Db,
  normalEntries: readonly [string, RaceDayAggregate][],
  lockedEntries: readonly [string, RaceDayAggregate][],
  refundPolicy: RefundPolicy,
  keepExisting: boolean,
  recordReturned: (rows: RaceDayAfterRow[]) => void,
): Promise<void> {
  const dateStatusExpr = keepExisting ? sql`CASE WHEN ${raceDays.timeEstimated} THEN excluded.date_status ELSE ${raceDays.dateStatus} END` : sql`excluded.date_status`;
  const dateStatusChanged = keepExisting ? sql`(${raceDays.timeEstimated} AND ${raceDays.dateStatus} IS DISTINCT FROM excluded.date_status)` : sql`${raceDays.dateStatus} IS DISTINCT FROM excluded.date_status`;
  for (const batch of chunks(normalEntries)) {
    recordReturned(await tx.insert(raceDays).values(batch.map(([, agg]) => buildRaceDayValues(agg, refundPolicy))).onConflictDoUpdate({
      target: [raceDays.venueId, raceDays.onDate],
      set: {
        firstRaceAt: sql`CASE WHEN ${raceDays.timeEstimated} AND ${raceDays.status} <> 'finished' THEN excluded.first_race_at ELSE ${raceDays.firstRaceAt} END`,
        dateStatus: dateStatusExpr,
        version: sql`CASE WHEN ${raceDays.status} NOT IN ('finished', 'cancelled') AND ((${raceDays.timeEstimated} AND ${raceDays.firstRaceAt} IS DISTINCT FROM excluded.first_race_at) OR (${dateStatusChanged} AND ${raceDays.dateStatus} = 'tentative' AND excluded.date_status = 'confirmed')) THEN ${raceDays.version} + 1 ELSE ${raceDays.version} END`,
      },
      setWhere: sql`(${raceDays.timeEstimated} AND ${raceDays.status} <> 'finished' AND ${raceDays.firstRaceAt} IS DISTINCT FROM excluded.first_race_at) OR ${dateStatusChanged}`,
    }).returning(DAY_RETURNING));
  }
  for (const batch of chunks(lockedEntries)) {
    recordReturned(await tx.insert(raceDays).values(batch.map(([, agg]) => buildRaceDayValues(agg, refundPolicy))).onConflictDoUpdate({
      target: [raceDays.venueId, raceDays.onDate],
      set: {
        dateStatus: dateStatusExpr,
        version: sql`CASE WHEN ${raceDays.status} NOT IN ('finished', 'cancelled') AND ${dateStatusChanged} AND ${raceDays.dateStatus} = 'tentative' AND excluded.date_status = 'confirmed' THEN ${raceDays.version} + 1 ELSE ${raceDays.version} END`,
      },
      setWhere: dateStatusChanged,
    }).returning(DAY_RETURNING));
  }
}

export async function upsertRaceDays(
  tx: Db,
  dayAgg: ReadonlyMap<string, RaceDayAggregate>,
  knownDayIdsByKey: ReadonlyMap<string, number>,
  lockedPastKeys?: ReadonlySet<string>,
  keepExisting = false,
): Promise<Map<string, number>> {
  const raceDayIdByKey = new Map(knownDayIdsByKey);
  if (dayAgg.size === 0) return raceDayIdByKey;
  const refundPolicy = await loadDefaultRefundPolicy(tx);
  const venueSlugById = new Map<number, string>();
  const { sorted: dayEntries, beforeById } = await lockAndSortRaceDayEntries(tx, [...dayAgg.entries()], knownDayIdsByKey);
  const normalEntries: [string, RaceDayAggregate][] = [];
  const lockedEntries: [string, RaceDayAggregate][] = [];
  for (const entry of dayEntries) {
    venueSlugById.set(entry[1].venueId, entry[1].venueSlug);
    if (lockedPastKeys?.has(entry[0])) lockedEntries.push(entry);
    else normalEntries.push(entry);
  }
  const returnedAfter: RaceDayAfterRow[] = [];
  await runDayUpsertBatches(tx, normalEntries, lockedEntries, refundPolicy, keepExisting, (rows) => {
    for (const row of rows) {
      raceDayIdByKey.set(`${venueSlugById.get(row.venueId)!}|${row.onDate}`, row.id);
      returnedAfter.push(row);
    }
  });
  await processRaceDayImportAlerts(tx, beforeById, returnedAfter);
  await fillMissingRaceDayIds(tx, dayEntries, raceDayIdByKey, venueSlugById);
  return raceDayIdByKey;
}
