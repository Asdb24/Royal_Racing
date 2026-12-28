import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { raceDays } from '@/db/schema';
import type { Result, Viewer } from '@/modules/identity';
import { cancelRaceDay, type CancelRaceDayHooks } from '@/modules/payments';
import { lockAndVerifyActor, requireActor } from '../actor';
import { recordAudit } from '../audit';
import type { RaceDayStatus } from '../types';
import { previewCancelRaceDay } from './cancel-race-day-preview';
import type { AdminCancelRaceDayError, AdminCancelRaceDayResult } from './types';

export { previewCancelRaceDay };

const MAX_PG_INT4 = 2_147_483_647;
const MAX_NOTE_LENGTH = 500;

class CancelRaceDayRollbackError extends Error {
  readonly payload: AdminCancelRaceDayError;
  constructor(payload: AdminCancelRaceDayError) {
    super('Cancel race day rollback');
    this.payload = payload;
  }
}

async function beginCancelRaceDayTx(
  tdb: Db,
  actor: Viewer | null,
  input: { raceDayId: number; confirmVenueName: string; note: string },
): Promise<{ actorId: string; prevStatus: RaceDayStatus }> {
  const row = (
    await queryRows<{
      id: number;
      status: RaceDayStatus;
      gate_open: boolean;
      name_en: string;
      name_ja: string | null;
    }>(
      tdb,
      sql`
        SELECT rd.id, rd.status, rd.gate_open, v.name_en, v.name_ja
        FROM race_days rd JOIN venues v ON v.id = rd.venue_id
        WHERE rd.id = ${input.raceDayId} FOR UPDATE OF rd
      `,
    )
  )[0];

  const auth = await lockAndVerifyActor(tdb, actor, 'admin');
  if (!auth.ok) throw new CancelRaceDayRollbackError(auth.error);
  if (!row) throw new CancelRaceDayRollbackError('NOT_FOUND');
  if (row.status === 'finished') throw new CancelRaceDayRollbackError('ALREADY_FINISHED');

  const typed = input.confirmVenueName.trim();
  const matchesEn = typed === row.name_en.trim();
  const matchesJa = row.name_ja !== null && typed === row.name_ja.trim();
  if (!matchesEn && !matchesJa) {
    throw new CancelRaceDayRollbackError('CONFIRMATION_MISMATCH');
  }

  await tdb
    .update(raceDays)
    .set({ status: 'cancelled', gateOpen: false })
    .where(eq(raceDays.id, Number(row.id)));
  await recordAudit(tdb, {
    actorId: auth.value.id,
    action: 'race_day.cancel_start',
    entity: 'race_day',
    entityId: String(row.id),
    before: { status: row.status, gateOpen: Boolean(row.gate_open) },
    after: {
      status: 'cancelled',
      gateOpen: false,
      note: input.note,
      resuming: row.status === 'cancelled',
    },
  });
  return { actorId: auth.value.id, prevStatus: row.status };
}

async function recordCancelOutcomeAudit(
  db: Db,
  actor: Viewer | null,
  info: { raceDayId: number; actorId: string; prevStatus: RaceDayStatus; note: string },
  summary: {
    expiredOrders: number;
    refundedOrders: number;
    refundedMinor: number;
    remainingPendingOrders: number;
    remainingPaidOrders: number;
  },
): Promise<void> {
  const isIncomplete = summary.remainingPendingOrders > 0 || summary.remainingPaidOrders > 0;
  await db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    // Canonical lock order: race_days -> users.
    await tdb.execute(sql`SELECT id FROM race_days WHERE id = ${info.raceDayId} FOR SHARE`);
    // Per-order cancellations already committed, so the audit entry must be written even if
    // the actor's admin role was revoked mid-run; record that fact explicitly instead of aborting.
    const actorAtFinish = await lockAndVerifyActor(tdb, actor, 'admin');
    await recordAudit(tdb, {
      actorId: info.actorId,
      action: isIncomplete ? 'race_day.cancel_incomplete' : 'race_day.cancel_complete',
      entity: 'race_day',
      entityId: String(info.raceDayId),
      before: { status: info.prevStatus },
      after: {
        status: 'cancelled',
        ...summary,
        note: info.note,
        ...(actorAtFinish.ok ? {} : { actorRevokedDuringRun: true }),
      },
    });
  });
}

export async function adminCancelRaceDay(
  db: Db,
  actor: Viewer | null,
  input: { raceDayId: number; confirmVenueName: string; note: string },
  hooks?: CancelRaceDayHooks,
): Promise<Result<AdminCancelRaceDayResult, AdminCancelRaceDayError>> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;

  const trimmedNote = input.note.trim();
  if (trimmedNote.length === 0) return { ok: false, error: 'NOTE_REQUIRED' };
  if (trimmedNote.length > MAX_NOTE_LENGTH) return { ok: false, error: 'NOTE_TOO_LONG' };
  if (!Number.isInteger(input.raceDayId) || input.raceDayId <= 0 || input.raceDayId > MAX_PG_INT4) {
    return { ok: false, error: 'NOT_FOUND' };
  }

  let startInfo: { actorId: string; prevStatus: RaceDayStatus };
  try {
    startInfo = await db.transaction((tx) =>
      beginCancelRaceDayTx(tx as unknown as Db, actor, { ...input, note: trimmedNote }),
    );
  } catch (err) {
    if (err instanceof CancelRaceDayRollbackError) return { ok: false, error: err.payload };
    throw err;
  }

  const cancelRes = await cancelRaceDay(
    db,
    {
      raceDayId: input.raceDayId,
      actorId: startInfo.actorId,
      note: trimmedNote,
    },
    hooks,
  );
  if (!cancelRes.ok) return { ok: false, error: 'NOT_FOUND' };

  await recordCancelOutcomeAudit(
    db,
    actor,
    { raceDayId: input.raceDayId, ...startInfo, note: trimmedNote },
    cancelRes.value,
  );
  return { ok: true, value: { raceDayId: input.raceDayId, ...cancelRes.value } };
}
