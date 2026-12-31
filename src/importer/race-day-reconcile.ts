import { asc, eq, inArray, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { raceDayAddOns, raceDays, races, venues } from '@/db/schema';
import { enqueueRaceAlertFanout } from '@/modules/alerts';
import { truncatePendingHoldsForRaceDays } from '@/modules/booking';
import { resolveRaceDayDateStatus, type DateStatus } from '@/modules/race-days';
import { chunks, defaultOpeningTime, sqlLocalTimestamp } from './batch';
import { isRaceDayLocked, type RaceDayStatus } from './race-day-lock';
import { findReferencedRaceDayIds } from './race-day-refs';

interface DepartedDayRow {
  id: number;
  venueSlug: string;
  onDate: string;
  firstRaceAt: Date;
  editedByAdminAt: Date | null;
  dateStatus: 'confirmed' | 'tentative';
  status: RaceDayStatus;
  version: number;
  country: 'US' | 'JP';
  timezone: string;
}

export interface ReconcileDayLockOptions {
  nowIso?: string;
  oldTimezoneBySlug?: ReadonlyMap<string, string>;
  /** Lets the file replace the schedule an admin set on a day that is not over. */
  overwriteAdminEdits?: boolean;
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
        editedByAdminAt: raceDays.editedByAdminAt,
        dateStatus: raceDays.dateStatus,
        status: raceDays.status,
        version: raceDays.version,
        country: venues.country,
        timezone: venues.timezone,
      })
      .from(raceDays)
      .innerJoin(venues, eq(raceDays.venueId, venues.id))
      .where(inArray(raceDays.id, batch))
      .orderBy(asc(raceDays.id))
      .for('update');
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
  shortenedIds: number[],
  overwriteAdminEdits = false,
): Promise<void> {
  if (day.status === 'cancelled') return;
  if (day.editedByAdminAt !== null && (locked || !overwriteAdminEdits)) return;
  const nextDateStatus = resolveRaceDayDateStatus(agg.dateStatuses);
  const canAlert = day.status !== 'finished';
  if (locked) {
    if (day.dateStatus !== nextDateStatus) {
      const confirms = canAlert && day.dateStatus === 'tentative' && nextDateStatus === 'confirmed';
      const nextVersion = confirms ? day.version + 1 : day.version;
      await tx.update(raceDays).set({ dateStatus: nextDateStatus, version: nextVersion }).where(eq(raceDays.id, day.id));
      if (confirms) {
        await enqueueRaceAlertFanout(tx, { event: 'date_confirmed', raceDayId: day.id, version: nextVersion, changes: { oldDateStatus: 'tentative', newDateStatus: 'confirmed' } });
      }
    }
    return;
  }

  const defaultExpr = sqlLocalTimestamp(day.onDate, defaultOpeningTime(day.country), day.timezone);
  const firstRaceAtExpr =
    agg.earliestStartsAt === null
      ? defaultExpr
      : sql`LEAST(${defaultExpr}, ${agg.earliestStartsAt.toISOString()}::timestamptz)`;

  const [updated] = await queryRows<{ first_race_at: Date | string; version: number }>(
    tx,
    sql`
      UPDATE race_days
      SET date_status = ${nextDateStatus}::date_status,
          first_race_at = ${firstRaceAtExpr},
          time_estimated = time_estimated OR edited_by_admin_at IS NOT NULL,
          edited_by_admin_at = NULL,
          version = CASE
            WHEN status NOT IN ('finished', 'cancelled')
              AND ((date_status = 'tentative' AND ${nextDateStatus}::date_status = 'confirmed')
                   OR first_race_at IS DISTINCT FROM ${firstRaceAtExpr})
            THEN version + 1 ELSE version END
      WHERE id = ${day.id}::int
        AND (date_status IS DISTINCT FROM ${nextDateStatus}::date_status
             OR first_race_at IS DISTINCT FROM ${firstRaceAtExpr}
             OR edited_by_admin_at IS NOT NULL)
      RETURNING first_race_at, version
    `,
  );
  if (!updated || !canAlert) return;
  const nextAt = new Date(updated.first_race_at);
  const nextVersion = Number(updated.version);
  if (day.dateStatus === 'tentative' && nextDateStatus === 'confirmed') {
    await enqueueRaceAlertFanout(tx, { event: 'date_confirmed', raceDayId: day.id, version: nextVersion, changes: { oldDateStatus: 'tentative', newDateStatus: 'confirmed' } });
  }
  if (nextAt.getTime() !== day.firstRaceAt.getTime()) {
    if (nextAt.getTime() < day.firstRaceAt.getTime()) shortenedIds.push(day.id);
    await enqueueRaceAlertFanout(tx, { event: 'time_changed', raceDayId: day.id, version: nextVersion, changes: { oldFirstRaceAt: day.firstRaceAt.toISOString(), newFirstRaceAt: nextAt.toISOString() } });
  }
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
  const shortenedIds: number[] = [];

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
    await updateOccupiedDay(tx, day, agg, locked, shortenedIds, opts?.overwriteAdminEdits === true);
  }

  if (shortenedIds.length > 0) {
    await truncatePendingHoldsForRaceDays(tx, shortenedIds);
  }
  await reconcileEmptyDays(tx, emptyIds);
}
