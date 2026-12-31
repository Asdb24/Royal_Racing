import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays } from '@/db/schema';
import { DEFAULT_RACE_DAY_STATUS } from '@/lib/baseline-defaults';
import { resolveRaceDayDateStatus } from '@/modules/race-days';
import type { RefundPolicy } from '@/modules/tickets';
import { chunks, defaultOpeningTime, sqlLocalTimestamp } from './batch';
import type { RaceDayAggregate } from './season-days';
import type { RaceDayAfterRow } from './season-days-alerts';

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

const DAY_RETURNING = {
  id: raceDays.id, venueId: raceDays.venueId, onDate: raceDays.onDate,
  status: raceDays.status, dateStatus: raceDays.dateStatus, firstRaceAt: raceDays.firstRaceAt, version: raceDays.version,
};

/**
 * Writes what the file says about each day. A schedule an admin set stays,
 * unless the run may replace such edits and the day is not over.
 */
export async function runDayUpsertBatches(
  tx: Db,
  normalEntries: readonly [string, RaceDayAggregate][],
  lockedEntries: readonly [string, RaceDayAggregate][],
  refundPolicy: RefundPolicy,
  overwriteAdminEdits: boolean,
  recordReturned: (rows: RaceDayAfterRow[]) => void,
): Promise<void> {
  const notEdited = sql`${raceDays.editedByAdminAt} IS NULL`;
  const mayReplace = overwriteAdminEdits ? sql`TRUE` : notEdited;
  const canOverwriteTime = sql`(${mayReplace} AND ${raceDays.status} NOT IN ('finished', 'cancelled'))`;
  const canOverwriteDate = sql`(${raceDays.status} <> 'cancelled' AND ${mayReplace})`;
  const replacesEdit = sql`(${canOverwriteTime} AND ${raceDays.editedByAdminAt} IS NOT NULL)`;
  const dateStatusExpr = sql`CASE WHEN ${canOverwriteDate} THEN excluded.date_status ELSE ${raceDays.dateStatus} END`;
  const dateStatusChanged = sql`(${canOverwriteDate} AND ${raceDays.dateStatus} IS DISTINCT FROM excluded.date_status)`;
  for (const batch of chunks(normalEntries)) {
    recordReturned(await tx.insert(raceDays).values(batch.map(([, agg]) => buildRaceDayValues(agg, refundPolicy))).onConflictDoUpdate({
      target: [raceDays.venueId, raceDays.onDate],
      set: {
        firstRaceAt: sql`CASE WHEN ${canOverwriteTime} THEN excluded.first_race_at ELSE ${raceDays.firstRaceAt} END`,
        timeEstimated: sql`CASE WHEN ${replacesEdit} THEN excluded.time_estimated ELSE ${raceDays.timeEstimated} END`,
        editedByAdminAt: sql`CASE WHEN ${replacesEdit} THEN NULL ELSE ${raceDays.editedByAdminAt} END`,
        dateStatus: dateStatusExpr,
        version: sql`CASE WHEN ${raceDays.status} NOT IN ('finished', 'cancelled') AND ((${canOverwriteTime} AND ${raceDays.firstRaceAt} IS DISTINCT FROM excluded.first_race_at) OR (${dateStatusChanged} AND ${raceDays.dateStatus} = 'tentative' AND excluded.date_status = 'confirmed')) THEN ${raceDays.version} + 1 ELSE ${raceDays.version} END`,
      },
      setWhere: sql`(${canOverwriteTime} AND ${raceDays.firstRaceAt} IS DISTINCT FROM excluded.first_race_at) OR ${dateStatusChanged} OR ${replacesEdit}`,
    }).returning(DAY_RETURNING));
  }
  const overDateChanged = sql`(${notEdited} AND ${dateStatusChanged})`;
  for (const batch of chunks(lockedEntries)) {
    recordReturned(await tx.insert(raceDays).values(batch.map(([, agg]) => buildRaceDayValues(agg, refundPolicy))).onConflictDoUpdate({
      target: [raceDays.venueId, raceDays.onDate],
      set: {
        dateStatus: sql`CASE WHEN ${overDateChanged} THEN excluded.date_status ELSE ${raceDays.dateStatus} END`,
        version: sql`CASE WHEN ${raceDays.status} NOT IN ('finished', 'cancelled') AND ${overDateChanged} AND ${raceDays.dateStatus} = 'tentative' AND excluded.date_status = 'confirmed' THEN ${raceDays.version} + 1 ELSE ${raceDays.version} END`,
      },
      setWhere: overDateChanged,
    }).returning(DAY_RETURNING));
  }
}
