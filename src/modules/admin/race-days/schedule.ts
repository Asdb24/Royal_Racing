import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { lockAndVerifyActor, requireActor } from '@/modules/access';
import { enqueueRaceAlertFanout } from '@/modules/alerts';
import { getLimits, lockLotteryForShare, truncatePendingHoldsForRaceDays } from '@/modules/booking';
import { checkDemoAdminAction } from '@/modules/demo';
import type { Result, Viewer } from '@/modules/identity';
import { recordAudit } from '../audit';
import type { RaceDayStatus } from '../types';

export interface UpdateRaceDayScheduleInput {
  raceDayId: number;
  expectedVersion: number;
  firstRaceAt: Date;
  timeEstimated: boolean;
  dateStatus: 'confirmed' | 'tentative';
  note: string;
  acknowledgeSoldTickets?: boolean;
}

export interface UpdateRaceDayScheduleResult {
  id: number;
  version: number;
  firstRaceAt: Date;
  timeEstimated: boolean;
  dateStatus: 'confirmed' | 'tentative';
  truncatedPendingOrders: number;
  alertsEnqueued: Array<'date_confirmed' | 'time_changed'>;
}

export type UpdateRaceDayScheduleError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'DEMO_READ_ONLY'
  | 'NOT_FOUND'
  | 'NOTE_REQUIRED'
  | 'NOTE_TOO_LONG'
  | 'INVALID_STATUS'
  | 'STALE_VERSION'
  | 'PAST_FIRST_RACE'
  | 'INVALID_DATE'
  | 'LOTTERY_ACTIVE'
  | { code: 'CONFIRM_SOLD_TICKETS_REQUIRED'; soldTicketCount: number };

class ScheduleRollbackError extends Error {
  readonly payload: UpdateRaceDayScheduleError;
  constructor(payload: UpdateRaceDayScheduleError) {
    super('Schedule rollback');
    this.payload = payload;
  }
}

async function persistScheduleAndAlerts(
  tdb: Db,
  actorId: string,
  isRealAdmin: boolean,
  day: { id: number; version: number; first_race_at: Date | string; time_estimated: boolean; date_status: 'confirmed' | 'tentative' },
  input: UpdateRaceDayScheduleInput,
  soldTicketCount: number,
  note: string,
): Promise<UpdateRaceDayScheduleResult> {
  const oldFirstRaceAt = new Date(day.first_race_at);
  const oldDateStatus = day.date_status;
  const nextVersion = Number(day.version) + 1;
  const editedAtSet = isRealAdmin ? sql`, edited_by_admin_at = clock_timestamp()` : sql``;
  await tdb.execute(sql`
    UPDATE race_days
    SET first_race_at = ${input.firstRaceAt.toISOString()}::timestamptz,
        time_estimated = ${input.timeEstimated}, date_status = ${input.dateStatus}::date_status, version = ${nextVersion}
        ${editedAtSet}
    WHERE id = ${input.raceDayId}
  `);
  const truncatedPendingOrders = input.firstRaceAt.getTime() < oldFirstRaceAt.getTime()
    ? await truncatePendingHoldsForRaceDays(tdb, [input.raceDayId]) : 0;
  await recordAudit(tdb, {
    actorId, action: 'race_day.schedule', entity: 'race_day', entityId: String(input.raceDayId),
    before: { firstRaceAt: oldFirstRaceAt.toISOString(), timeEstimated: Boolean(day.time_estimated), dateStatus: oldDateStatus },
    after: { firstRaceAt: input.firstRaceAt.toISOString(), timeEstimated: input.timeEstimated, dateStatus: input.dateStatus, soldTicketCount, note },
  });
  const alertsEnqueued: Array<'date_confirmed' | 'time_changed'> = [];
  const changes = { oldDateStatus, newDateStatus: input.dateStatus, oldFirstRaceAt: oldFirstRaceAt.toISOString(), newFirstRaceAt: input.firstRaceAt.toISOString() };
  if (oldDateStatus === 'tentative' && input.dateStatus === 'confirmed') {
    await enqueueRaceAlertFanout(tdb, { event: 'date_confirmed', raceDayId: input.raceDayId, version: nextVersion, changes });
    alertsEnqueued.push('date_confirmed');
  }
  if (oldFirstRaceAt.getTime() !== input.firstRaceAt.getTime()) {
    await enqueueRaceAlertFanout(tdb, { event: 'time_changed', raceDayId: input.raceDayId, version: nextVersion, changes });
    alertsEnqueued.push('time_changed');
  }
  return { id: input.raceDayId, version: nextVersion, firstRaceAt: input.firstRaceAt, timeEstimated: input.timeEstimated, dateStatus: input.dateStatus, truncatedPendingOrders, alertsEnqueued };
}

async function runUpdateScheduleTx(
  tdb: Db,
  actor: Viewer | null,
  input: UpdateRaceDayScheduleInput,
  note: string,
): Promise<UpdateRaceDayScheduleResult> {
  // Canonical lock order: 1. race_days (FOR UPDATE) -> 3. lotteries (FOR SHARE) -> 5. users (FOR SHARE) -> 6. orders -> 10. seat_claims
  const [day] = await queryRows<{
    id: number; status: RaceDayStatus; date_status: 'confirmed' | 'tentative';
    first_race_at: Date | string; time_estimated: boolean; version: number;
  }>(tdb, sql`SELECT id, status, date_status, first_race_at, time_estimated, version FROM race_days WHERE id = ${input.raceDayId} FOR UPDATE`);
  const lottery = await lockLotteryForShare(tdb, input.raceDayId);
  const auth = await lockAndVerifyActor(tdb, actor, 'admin');
  if (!auth.ok) throw new ScheduleRollbackError(auth.error);
  if (checkDemoAdminAction(auth.value, 'updateRaceDayScheduleAction') !== 'ALLOW') {
    throw new ScheduleRollbackError('DEMO_READ_ONLY');
  }
  if (!day) throw new ScheduleRollbackError('NOT_FOUND');

  if (day.status === 'finished' || day.status === 'cancelled') throw new ScheduleRollbackError('INVALID_STATUS');
  if (Number(day.version) !== input.expectedVersion) throw new ScheduleRollbackError('STALE_VERSION');
  const [clk] = await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`);
  if ((day.status === 'draft' || day.status === 'on_sale') && input.firstRaceAt.getTime() <= new Date(clk!.now).getTime()) {
    throw new ScheduleRollbackError('PAST_FIRST_RACE');
  }
  if (lottery && (lottery.status === 'scheduled' || lottery.status === 'open' || lottery.status === 'claim_window')) {
    const limits = await getLimits(tdb);
    const newCutoffMs = input.firstRaceAt.getTime() - limits.salesCloseMinutes * 60_000;
    const closesMs = lottery.registrationClosesAt.getTime();
    const claimEndsMs = lottery.claimEndsAt?.getTime() ?? null;
    if (
      newCutoffMs < closesMs ||
      (lottery.status !== 'claim_window' && newCutoffMs <= closesMs) ||
      (claimEndsMs !== null && newCutoffMs < claimEndsMs)
    ) {
      throw new ScheduleRollbackError('LOTTERY_ACTIVE');
    }
  }
  const [soldRow] = await queryRows<{ c: number }>(tdb, sql`SELECT count(*)::int AS c FROM tickets WHERE race_day_id = ${input.raceDayId} AND status IN ('valid', 'used')`);
  const soldTicketCount = Number(soldRow?.c ?? 0);
  if (soldTicketCount > 0 && input.acknowledgeSoldTickets !== true) {
    throw new ScheduleRollbackError({ code: 'CONFIRM_SOLD_TICKETS_REQUIRED', soldTicketCount });
  }
  return persistScheduleAndAlerts(tdb, auth.value.id, auth.value.isDemo !== true, day, input, soldTicketCount, note);
}

export async function updateRaceDaySchedule(
  db: Db,
  actor: Viewer | null,
  input: UpdateRaceDayScheduleInput,
): Promise<Result<UpdateRaceDayScheduleResult, UpdateRaceDayScheduleError>> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;
  if (!isPgId(input.raceDayId)) return { ok: false, error: 'NOT_FOUND' };
  const note = input.note.trim();
  if (note.length === 0) return { ok: false, error: 'NOTE_REQUIRED' };
  if (note.length > 500) return { ok: false, error: 'NOTE_TOO_LONG' };
  if (!Number.isFinite(input.firstRaceAt.getTime())) return { ok: false, error: 'INVALID_DATE' };

  try {
    const value = await db.transaction((tx) => runUpdateScheduleTx(tx as unknown as Db, actor, input, note));
    return { ok: true, value };
  } catch (err) {
    if (err instanceof ScheduleRollbackError) return { ok: false, error: err.payload };
    throw err;
  }
}
