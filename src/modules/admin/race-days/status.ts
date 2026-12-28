import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { raceDays } from '@/db/schema';
import type { Result, Viewer } from '@/modules/identity';
import { lockAndVerifyActor, requireActor } from '../actor';
import { recordAudit } from '../audit';
import { readSettingsSnapshot } from '../settings';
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
  refundPolicy: RefundPolicy | null;
}

async function snapshotPolicyForSale(
  tdb: Db,
  day: { id: number; first_race_at: Date | string; refund_policy: RefundPolicy | null },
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
  if (day.refund_policy !== null) return day.refund_policy;
  return {
    fullBeforeHours: settingsSnap.values.refundFullHours,
    partialBeforeHours: settingsSnap.values.refundPartialHours,
    partialBps: settingsSnap.values.refundPartialBps,
  };
}

async function runChangeStatusTx(
  tdb: Db,
  actor: Viewer | null,
  input: { raceDayId: number; from: RaceDayStatus; to: RaceDayStatus },
): Promise<ChangeRaceDayStatusResult> {
  // Lock order: race_days FIRST, then users.
  const dayRows = await queryRows<{
    id: number;
    status: RaceDayStatus;
    first_race_at: Date | string;
    version: number;
    refund_policy: RefundPolicy | null;
  }>(
    tdb,
    sql`
      SELECT id, status, first_race_at, version, refund_policy
      FROM race_days WHERE id = ${input.raceDayId} FOR UPDATE
    `,
  );

  // Verify admin BEFORE checking race day existence or state.
  const auth = await lockAndVerifyActor(tdb, actor, 'admin');
  if (!auth.ok) throw new StatusRollbackError(auth.error);

  const day = dayRows[0];
  if (!day) throw new StatusRollbackError('NOT_FOUND');
  const allowed = ALLOWED_TRANSITIONS[input.from];
  if (!allowed || !allowed.includes(input.to)) throw new StatusRollbackError('INVALID_TRANSITION');
  if (day.status !== input.from) throw new StatusRollbackError('STALE_STATUS');

  const nextPolicy =
    input.to === 'on_sale' ? await snapshotPolicyForSale(tdb, day) : (day.refund_policy ?? null);
  const nextVersion = Number(day.version) + 1;
  await tdb
    .update(raceDays)
    .set({ status: input.to, version: nextVersion, refundPolicy: nextPolicy })
    .where(eq(raceDays.id, day.id));
  await recordAudit(tdb, {
    actorId: auth.value.id,
    action: 'race_day.status',
    entity: 'race_day',
    entityId: String(day.id),
    before: { status: day.status },
    after: {
      status: input.to,
      ...(day.refund_policy === null && nextPolicy !== null ? { refundPolicy: nextPolicy } : {}),
    },
  });
  return { id: Number(day.id), status: input.to, version: nextVersion, refundPolicy: nextPolicy };
}

export async function changeRaceDayStatus(
  db: Db,
  actor: Viewer | null,
  input: { raceDayId: number; from: RaceDayStatus; to: RaceDayStatus },
): Promise<Result<ChangeRaceDayStatusResult, ChangeStatusError>> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;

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
