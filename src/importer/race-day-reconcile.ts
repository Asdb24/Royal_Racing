import { eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDayAddOns, raceDays, races, venues } from '@/db/schema';
import { resolveRaceDayDateStatus, type DateStatus } from '@/modules/race-days';
import { chunks, defaultOpeningTime, sqlLocalTimestamp } from './batch';
import { isRaceDayLocked, type RaceDayStatus } from './race-day-lock';
import { findReferencedRaceDayIds } from './race-day-refs';

interface DepartedDayRow {
  id: number;
  venueSlug: string;
  onDate: string;
  firstRaceAt: Date;
  timeEstimated: boolean;
  dateStatus: 'confirmed' | 'tentative';
  status: RaceDayStatus;
  country: 'US' | 'JP';
  timezone: string;
}

export interface ReconcileDayLockOptions {
  nowIso?: string;
  oldTimezoneBySlug?: ReadonlyMap<string, string>;
}

interface RemainingAgg {
  count: number;
  dateStatuses: DateStatus[];
  earliestStartsAt: Date | null;
}

async function loadDepartedDays(tx: Db, ids: readonly number[]): Promise<DepartedDayRow[]> {
  const days: DepartedDayRow[] = [];
  for (const batch of chunks(ids)) {
    const rows = await tx
      .select({
        id: raceDays.id,
        venueSlug: venues.slug,
        onDate: raceDays.onDate,
        firstRaceAt: raceDays.firstRaceAt,
        timeEstimated: raceDays.timeEstimated,
        dateStatus: raceDays.dateStatus,
        status: raceDays.status,
        country: venues.country,
        timezone: venues.timezone,
      })
      .from(raceDays)
      .innerJoin(venues, eq(raceDays.venueId, venues.id))
      .where(inArray(raceDays.id, batch));
    days.push(...rows);
  }
  return days;
}

async function loadRemainingAggByDay(
  tx: Db,
  ids: readonly number[],
): Promise<Map<number, RemainingAgg>> {
  const byDay = new Map<number, RemainingAgg>();
  for (const batch of chunks(ids)) {
    const rows = await tx
      .select({
        raceDayId: races.raceDayId,
        dateStatus: races.dateStatus,
        startsAt: races.startsAt,
      })
      .from(races)
      .where(inArray(races.raceDayId, batch));
    for (const r of rows) {
      const agg = byDay.get(r.raceDayId) ?? { count: 0, dateStatuses: [], earliestStartsAt: null };
      agg.count++;
      agg.dateStatuses.push(r.dateStatus);
      if (
        r.startsAt !== null &&
        (agg.earliestStartsAt === null || r.startsAt.getTime() < agg.earliestStartsAt.getTime())
      ) {
        agg.earliestStartsAt = r.startsAt;
      }
      byDay.set(r.raceDayId, agg);
    }
  }
  return byDay;
}

async function updateOccupiedDay(
  tx: Db,
  day: DepartedDayRow,
  agg: RemainingAgg,
  locked: boolean,
): Promise<void> {
  const nextDateStatus = resolveRaceDayDateStatus(agg.dateStatuses);
  if (locked || !day.timeEstimated) {
    if (day.dateStatus !== nextDateStatus) {
      await tx.update(raceDays).set({ dateStatus: nextDateStatus }).where(eq(raceDays.id, day.id));
    }
    return;
  }

  const defaultExpr = sqlLocalTimestamp(day.onDate, defaultOpeningTime(day.country), day.timezone);
  const firstRaceAtExpr =
    agg.earliestStartsAt === null
      ? defaultExpr
      : sql`LEAST(${defaultExpr}, ${agg.earliestStartsAt.toISOString()}::timestamptz)`;

  await tx.execute(sql`
    UPDATE race_days
    SET date_status = ${nextDateStatus}::date_status,
        first_race_at = ${firstRaceAtExpr}
    WHERE id = ${day.id}::int
      AND (date_status IS DISTINCT FROM ${nextDateStatus}::date_status
           OR first_race_at IS DISTINCT FROM ${firstRaceAtExpr})
  `);
}

async function reconcileEmptyDays(tx: Db, emptyIds: readonly number[]): Promise<void> {
  if (emptyIds.length === 0) return;
  const referenced = await findReferencedRaceDayIds(tx, emptyIds);
  const toCancel = emptyIds.filter((id) => referenced.has(id));
  const toDelete = emptyIds.filter((id) => !referenced.has(id));

  for (const batch of chunks(toCancel)) {
    await tx
      .update(raceDays)
      .set({
        status: 'cancelled',
        gateOpen: false,
        version: sql`CASE WHEN ${raceDays.status} <> 'cancelled' THEN ${raceDays.version} + 1 ELSE ${raceDays.version} END`,
      })
      .where(inArray(raceDays.id, batch));
  }
  for (const batch of chunks(toDelete)) {
    await tx.delete(raceDayAddOns).where(inArray(raceDayAddOns.raceDayId, batch));
    await tx.delete(raceDays).where(inArray(raceDays.id, batch));
  }
}

export async function reconcileDepartedRaceDays(
  tx: Db,
  oldRaceDayIds: ReadonlySet<number>,
  opts?: ReconcileDayLockOptions,
): Promise<void> {
  if (oldRaceDayIds.size === 0) return;
  const ids = [...oldRaceDayIds].sort((a, b) => a - b);
  const days = await loadDepartedDays(tx, ids);
  if (days.length === 0) return;

  const remainingByDay = await loadRemainingAggByDay(tx, ids);
  const emptyIds: number[] = [];

  for (const day of days) {
    const locked = isRaceDayLocked({
      onDate: day.onDate,
      status: day.status,
      oldTimezone: opts?.oldTimezoneBySlug?.get(day.venueSlug) ?? day.timezone,
      newTimezone: day.timezone,
      nowIso: opts?.nowIso,
    });
    const agg = remainingByDay.get(day.id);
    if (!agg || agg.count === 0) {
      if (!locked) emptyIds.push(day.id);
      continue;
    }
    await updateOccupiedDay(tx, day, agg, locked);
  }

  await reconcileEmptyDays(tx, emptyIds);
}
