import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { raceDays } from '@/db/schema';
import { enqueueRaceAlertFanout } from '@/modules/alerts';
import { lockLotteryForShare } from '@/modules/booking';
import {
  checkDemoAdminAction,
  isRaceDayStatusProtectedFromDemo,
} from '@/modules/demo';
import type { Result, Viewer } from '@/modules/identity';
import { lockAndVerifyActor, requireActor } from '@/modules/access';
import { recordAudit } from '../audit';
import { readSettingsSnapshot, toRefundPolicy } from '../settings';
import type { ChangeStatusError, RaceDayStatus, RefundPolicy } from '../types';

const ALLOWED_TRANSITIONS: Record<RaceDayStatus, readonly RaceDayStatus[]> = {
  draft: ['on_sale'],
  on_sale: ['closed'],
  closed: ['on_sale', 'finished'],
  finished: [],
  cancelled: [],
};

export function allowedTransitionsFor(status: RaceDayStatus): RaceDayStatus[] {
  return [...ALLOWED_TRANSITIONS[status]];
}

class StatusRollbackError extends Error {
  readonly payload: ChangeStatusError;
  constructor(payload: ChangeStatusError) {
    super('Status rollback');
    this.payload = payload;
  }
}

export interface ChangeRaceDayStatusResult {
  id: number;
  status: RaceDayStatus;
  version: number;
  refundPolicy: RefundPolicy;
}

async function snapshotPolicyForSale(
  tdb: Db,
  day: { id: number; status: RaceDayStatus; first_race_at: Date | string; refund_policy: RefundPolicy },
): Promise<RefundPolicy> {
  const settingsSnap = await readSettingsSnapshot(tdb);
  const [clockRow] = await queryRows<{ now: Date | string }>(
    tdb,
    sql`SELECT clock_timestamp() AS now`,
  );
  const nowMs = new Date(clockRow!.now).getTime();
  const cutoffMs =
    new Date(day.first_race_at).getTime() - settingsSnap.values.salesCloseMinutes * 60_000;
  if (cutoffMs <= nowMs) {
    throw new StatusRollbackError('PAST_CUTOFF');
  }
  const [priceCount] = await queryRows<{ c: number }>(
    tdb,
    sql`SELECT count(*)::int AS c FROM race_day_stands WHERE race_day_id = ${day.id}`,
  );
  if (Number(priceCount?.c ?? 0) === 0) {
    throw new StatusRollbackError('NO_PRICES');
  }
  return day.status === 'draft' ? toRefundPolicy(settingsSnap.values) : day.refund_policy;
}

/** Shares the venue row, so nobody can close the racecourse while one of its days goes on sale. */
async function requireOpenVenue(tdb: Db, raceDayId: number): Promise<void> {
  const [venue] = await queryRows<{ status: string }>(
    tdb,
    sql`SELECT status FROM venues WHERE id = (SELECT venue_id FROM race_days WHERE id = ${raceDayId}) FOR SHARE`,
  );
  if (venue?.status === 'closed' || venue?.status === 'suspended') throw new StatusRollbackError('VENUE_INACTIVE');
}

async function ensureRaceStartedIfFinishing(tdb: Db, dayId: number, to: RaceDayStatus): Promise<void> {
  if (to !== 'finished') return;
  const [startedRow] = await queryRows<{ started: boolean }>(
    tdb,
    sql`SELECT (first_race_at <= clock_timestamp()) AS started FROM race_days WHERE id = ${dayId}`,
  );
  if (!startedRow?.started) {
    throw new StatusRollbackError('BEFORE_FIRST_RACE');
  }
}

async function assertDemoMayChangeStatus(
  tdb: Db,
  actor: Viewer,
  raceDayId: number,
): Promise<void> {
  if (actor.isDemo !== true) return;
  const targetIsDemo = !(await isRaceDayStatusProtectedFromDemo(tdb, raceDayId));
  if (checkDemoAdminAction(actor, 'changeRaceDayStatusAction', { targetIsDemo }) !== 'ALLOW') {
    throw new StatusRollbackError('DEMO_READ_ONLY');
  }
}

async function runChangeStatusTx(
  tdb: Db,
  actor: Viewer | null,
  input: { raceDayId: number; from: RaceDayStatus; to: RaceDayStatus },
): Promise<ChangeRaceDayStatusResult> {
  // Lock order: race_days (1), lotteries (3), then users (5), then the venue.
  const dayRows = await queryRows<{
    id: number; status: RaceDayStatus; first_race_at: Date | string; version: number; refund_policy: RefundPolicy;
  }>(tdb, sql`SELECT id, status, first_race_at, version, refund_policy FROM race_days WHERE id = ${input.raceDayId} FOR UPDATE`);
  const lottery = await lockLotteryForShare(tdb, input.raceDayId);

  // Verify admin BEFORE checking race day existence or state.
  const auth = await lockAndVerifyActor(tdb, actor, 'admin');
  if (!auth.ok) throw new StatusRollbackError(auth.error);

  const day = dayRows[0];
  if (!day) throw new StatusRollbackError('NOT_FOUND');
  await assertDemoMayChangeStatus(tdb, auth.value, Number(day.id));
  const allowed = ALLOWED_TRANSITIONS[input.from];
  if (!allowed || !allowed.includes(input.to)) throw new StatusRollbackError('INVALID_TRANSITION');
  if (day.status !== input.from) throw new StatusRollbackError('STALE_STATUS');
  if (
    input.from === 'on_sale' &&
    input.to === 'closed' &&
    lottery &&
    (lottery.status === 'scheduled' || lottery.status === 'open' || lottery.status === 'claim_window')
  ) {
    throw new StatusRollbackError('LOTTERY_ACTIVE');
  }
  await ensureRaceStartedIfFinishing(tdb, day.id, input.to);

  if (input.to === 'on_sale') await requireOpenVenue(tdb, day.id);
  const nextPolicy = input.to === 'on_sale' ? await snapshotPolicyForSale(tdb, day) : day.refund_policy;
  const nextVersion = Number(day.version) + 1;
  await tdb
    .update(raceDays)
    .set({ status: input.to, version: nextVersion, refundPolicy: nextPolicy, ...(input.to === 'finished' ? { gateOpen: false } : {}) })
    .where(eq(raceDays.id, day.id));
  await recordAudit(tdb, {
    actorId: auth.value.id, action: 'race_day.status', entity: 'race_day', entityId: String(day.id),
    before: { status: day.status },
    after: { status: input.to, ...(day.status === 'draft' && input.to === 'on_sale' ? { refundPolicy: nextPolicy } : {}) },
  });
  const hasActiveLottery =
    lottery !== null && lottery.status !== 'completed' && lottery.status !== 'cancelled';
  if (input.to === 'on_sale' && !hasActiveLottery) {
    await enqueueRaceAlertFanout(tdb, {
      event: 'on_sale',
      raceDayId: Number(day.id),
      version: nextVersion,
      actorIsDemo: auth.value.isDemo === true,
    });
  }
  return { id: Number(day.id), status: input.to, version: nextVersion, refundPolicy: nextPolicy };
}

export async function changeRaceDayStatus(
  db: Db,
  actor: Viewer | null,
  input: { raceDayId: number; from: RaceDayStatus; to: RaceDayStatus },
): Promise<Result<ChangeRaceDayStatusResult, ChangeStatusError>> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;
  if (!isPgId(input.raceDayId)) return { ok: false, error: 'NOT_FOUND' };

  try {
    const value = await db.transaction((tx) =>
      runChangeStatusTx(tx as unknown as Db, actor, input),
    );
    return { ok: true, value };
  } catch (err) {
    if (err instanceof StatusRollbackError) {
      return { ok: false, error: err.payload };
    }
    throw err;
  }
}
