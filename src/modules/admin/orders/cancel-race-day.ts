import { isPgId } from '@/db/int4';
import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { raceDays } from '@/db/schema';
import { checkDemoAdminAction, isRaceDayStatusProtectedFromDemo } from '@/modules/demo';
import type { Result, Viewer } from '@/modules/identity';
import {
  closeLockedOnSalePackagesTx,
  lockPackagesForRaceDayCancelTx,
  reconcileCancelledRaceDay,
  type CancelledRaceDaySummary,
  type CancelRaceDayHooks,
} from '@/modules/payments';
import { lockAndVerifyActor, requireActor } from '@/modules/access';
import { recordAudit } from '../audit';
import type { RaceDayStatus } from '../types';
import { cancelActiveLotteryInCancelTx } from './cancel-race-day-lottery';
import { fetchCancelOrderSnapshot, previewCancelRaceDay } from './cancel-race-day-preview';
import type {
  AdminCancelRaceDayError,
  AdminCancelRaceDayResult,
  CancelRaceDayExpectedSnapshot,
  CancelRaceDaySnapshot,
} from './types';

export { previewCancelRaceDay };

const MAX_NOTE_LENGTH = 500;

class CancelRaceDayRollbackError extends Error {
  readonly payload: AdminCancelRaceDayError;
  constructor(payload: AdminCancelRaceDayError) {
    super('Cancel race day rollback');
    this.payload = payload;
  }
}

function hasInvalidTotalEntry(
  totals: ReadonlyArray<{ currency: string; amountMinor: number }>,
): boolean {
  return totals.some(
    (t) =>
      (t.currency !== 'JPY' && t.currency !== 'USD') ||
      !Number.isSafeInteger(t.amountMinor) ||
      t.amountMinor < 0,
  );
}

function normalizeCurrencyTotals(
  totals: ReadonlyArray<{ currency: string; amountMinor: number }>,
): Array<{ currency: string; amountMinor: number }> {
  return totals
    .filter((t) => t.amountMinor > 0)
    .map((t) => ({ currency: t.currency, amountMinor: t.amountMinor }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

function snapshotsMatch(
  expected: CancelRaceDayExpectedSnapshot,
  actual: CancelRaceDaySnapshot,
): boolean {
  if (
    expected.pendingOrders < 0 ||
    expected.refundableOrders < 0 ||
    expected.pendingOrders !== actual.pendingOrders ||
    expected.refundableOrders !== actual.refundableOrders ||
    hasInvalidTotalEntry(expected.totalsByCurrency)
  ) {
    return false;
  }
  const expTotals = normalizeCurrencyTotals(expected.totalsByCurrency);
  const actTotals = normalizeCurrencyTotals(actual.totalsByCurrency);
  if (expTotals.length !== actTotals.length) return false;
  for (let i = 0; i < expTotals.length; i += 1) {
    const e = expTotals[i]!;
    const a = actTotals[i]!;
    if (e.currency !== a.currency || e.amountMinor !== a.amountMinor) return false;
  }
  return true;
}

/** A demo admin may only cancel a race day that no real customer uses or waits for. */
async function assertDemoMayCancel(tdb: Db, actor: Viewer, raceDayId: number): Promise<void> {
  if (actor.isDemo !== true) return;
  const targetIsDemo = !(await isRaceDayStatusProtectedFromDemo(tdb, raceDayId));
  if (checkDemoAdminAction(actor, 'cancelRaceDayAction', { targetIsDemo }) !== 'ALLOW') {
    throw new CancelRaceDayRollbackError('DEMO_READ_ONLY');
  }
}

async function stopSelling(tdb: Db, raceDayId: number, status: RaceDayStatus): Promise<void> {
  const version = status === 'cancelled' ? {} : { version: sql`${raceDays.version} + 1` };
  await tdb
    .update(raceDays)
    .set({ status: 'cancelled', gateOpen: false, ...version })
    .where(eq(raceDays.id, raceDayId));
}

async function beginCancelRaceDayTx(
  tdb: Db,
  actor: Viewer | null,
  input: {
    raceDayId: number;
    confirmVenueName: string;
    note: string;
    expectedSnapshot?: CancelRaceDayExpectedSnapshot;
  },
): Promise<{ actorId: string; prevStatus: RaceDayStatus }> {
  const row = (
    await queryRows<{
      id: number; status: RaceDayStatus; gate_open: boolean; name_en: string; name_ja: string | null;
    }>(
      tdb,
      sql`
        SELECT rd.id, rd.status, rd.gate_open, v.name_en, v.name_ja
        FROM race_days rd JOIN venues v ON v.id = rd.venue_id
        WHERE rd.id = ${input.raceDayId} FOR UPDATE OF rd
      `,
    )
  )[0];
  // Canonical lock order: race_days (1) -> packages (2) -> lotteries (3) -> users (5) -> lottery_entries (15)
  const lockedPackages = await lockPackagesForRaceDayCancelTx(tdb, input.raceDayId);
  const lottery = (
    await queryRows<{ id: number; status: string }>(
      tdb,
      sql`SELECT id, status FROM lotteries WHERE race_day_id = ${input.raceDayId} FOR UPDATE`,
    )
  )[0];
  const auth = await lockAndVerifyActor(tdb, actor, 'admin');
  if (!auth.ok) throw new CancelRaceDayRollbackError(auth.error);
  if (!row) throw new CancelRaceDayRollbackError('NOT_FOUND');
  await assertDemoMayCancel(tdb, auth.value, input.raceDayId);
  if (row.status === 'finished') throw new CancelRaceDayRollbackError('ALREADY_FINISHED');
  const typed = input.confirmVenueName.trim();
  if (typed !== row.name_en.trim() && typed !== row.name_ja?.trim()) {
    throw new CancelRaceDayRollbackError('CONFIRMATION_MISMATCH');
  }
  if (input.expectedSnapshot && row.status !== 'cancelled') {
    const actual = await fetchCancelOrderSnapshot(tdb, Number(row.id));
    if (!snapshotsMatch(input.expectedSnapshot, actual)) {
      throw new CancelRaceDayRollbackError({ code: 'PREVIEW_CHANGED', latest: actual });
    }
  }
  await stopSelling(tdb, Number(row.id), row.status);
  const closedPackageIds = await closeLockedOnSalePackagesTx(tdb, lockedPackages);
  const lotteryCancelled = await cancelActiveLotteryInCancelTx(tdb, lottery);
  await recordAudit(tdb, {
    actorId: auth.value.id, action: 'race_day.cancel_start', entity: 'race_day', entityId: String(row.id),
    before: { status: row.status, gateOpen: Boolean(row.gate_open) },
    after: {
      status: 'cancelled', gateOpen: false, note: input.note, resuming: row.status === 'cancelled',
      ...(lotteryCancelled ? { lotteryCancelled: true } : {}),
      ...(closedPackageIds.length > 0 ? { closedPackageIds } : {}),
    },
  });
  return { actorId: auth.value.id, prevStatus: row.status };
}

async function recordCancelOutcomeAudit(
  db: Db,
  actor: Viewer | null,
  info: { raceDayId: number; actorId: string; prevStatus: RaceDayStatus; note: string },
  summary: CancelledRaceDaySummary,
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
  input: {
    raceDayId: number;
    confirmVenueName: string;
    note: string;
    expectedSnapshot?: CancelRaceDayExpectedSnapshot;
  },
  hooks?: CancelRaceDayHooks,
): Promise<Result<AdminCancelRaceDayResult, AdminCancelRaceDayError>> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;

  if (preAuth.value.isDemo === true && isPgId(input.raceDayId)) {
    const isProtected = await isRaceDayStatusProtectedFromDemo(db, input.raceDayId);
    if (
      isProtected &&
      checkDemoAdminAction(preAuth.value, 'cancelRaceDayAction', { targetIsDemo: false }) !== 'ALLOW'
    ) {
      return { ok: false, error: 'DEMO_READ_ONLY' };
    }
  }

  const trimmedNote = input.note.trim();
  if (trimmedNote.length === 0) return { ok: false, error: 'NOTE_REQUIRED' };
  if (trimmedNote.length > MAX_NOTE_LENGTH) return { ok: false, error: 'NOTE_TOO_LONG' };
  if (!isPgId(input.raceDayId)) {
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

  const cancelRes = await reconcileCancelledRaceDay(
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
