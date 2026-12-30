import { isPgId } from '@/db/int4';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { requireActor } from '@/modules/access';
import { checkDemoAdminAction } from '@/modules/demo';
import type { Result, Viewer } from '@/modules/identity';
import {
  executeRefundLockedOrderTx,
  loadRefundDayMetaMap,
  lockRefundDaysAndPackage,
  preReadOrderForRefund,
  type RefundActiveTicket,
  type RefundLoadContext,
} from '@/modules/payments';
import { closePendingResaleOrdersOfSeller } from '@/modules/payments/cancel-race-day-pending';
import { recordAudit } from '../audit';
import {
  lockOrderAndRows,
  lockUsersAndVerifyAdmin,
  RefundRollbackError,
} from './refund-lock';
import type { AdminRefundOrderError, AdminRefundOrderResult } from './types';

const MAX_NOTE_LENGTH = 500;

async function preReadAndLockActors(tdb: Db, actor: Viewer, orderId: number) {
  const ref = await preReadOrderForRefund(tdb, orderId);
  if (!ref) {
    await lockUsersAndVerifyAdmin(tdb, actor.id, null, []);
    throw new RefundRollbackError('NOT_FOUND');
  }
  // Canonical lock order: 1. race_days -> 2. packages -> 5. users (1 query ASC) -> 6..12
  const days = await lockRefundDaysAndPackage(tdb, ref.dayIds, ref.package_id);
  const verifiedActor = await lockUsersAndVerifyAdmin(tdb, actor.id, ref.user_id, ref.holderIds);
  if (checkDemoAdminAction(verifiedActor, 'refundOrderAction', { targetIsDemo: ref.is_demo }) !== 'ALLOW') {
    throw new RefundRollbackError('DEMO_READ_ONLY');
  }
  if (days.length === 0) throw new RefundRollbackError('NOT_FOUND');
  return { ref, days, verifiedActor };
}

function buildAdminRefundContext(
  ref: { race_day_id: number; package_id: number | null; user_id: string | null },
  locked: Awaited<ReturnType<typeof lockOrderAndRows>>,
  dayMetaById: Awaited<ReturnType<typeof loadRefundDayMetaMap>>,
): RefundLoadContext {
  const anchor = dayMetaById.get(Number(ref.race_day_id))!;
  const hasRemainingUsedTickets = locked.ticketRows.some((t) => t.status === 'used');
  const activeTickets = locked.ticketRows.filter((t): t is RefundActiveTicket => t.status === 'valid');
  const activeTicketIds = new Set(activeTickets.map((t) => Number(t.id)));
  const activeAddOns = hasRemainingUsedTickets ? [] : locked.addOnRows.filter((a) => a.cancelled_at === null);
  return {
    raceDayId: Number(ref.race_day_id),
    onDate: anchor.onDate,
    direction: anchor.direction,
    venueName: anchor.venueName,
    raceName: anchor.raceName,
    dayMetaById,
    orderId: Number(locked.orderRow.id),
    userId: locked.orderRow.user_id,
    isDemo: locked.orderRow.is_demo === true,
    currency: locked.orderRow.currency,
    succeededPaymentId: locked.settling!.id,
    paymentAmountMinor: locked.settling!.amountMinor,
    paymentAlreadyRefundedMinor: locked.settling!.refundedMinor,
    hasRemainingUsedTickets,
    hasRemainingActiveItems: hasRemainingUsedTickets,
    activeTickets,
    activeAddOns,
    pendingTransfers: locked.pendingTransfers.filter((tr) => activeTicketIds.has(tr.ticket_id)),
    activeResaleListingIds: locked.activeResaleListingIds,
    now: locked.now,
  };
}

async function runAdminRefundTx(
  tdb: Db,
  actor: Viewer,
  input: { orderId: number; expectedAmountMinor: number; note: string },
): Promise<AdminRefundOrderResult> {
  const { ref, days, verifiedActor } = await preReadAndLockActors(tdb, actor, input.orderId);
  const locked = await lockOrderAndRows(tdb, input.orderId, {
    race_day_id: Number(ref.race_day_id),
    package_id: ref.package_id,
    user_id: ref.user_id,
  });
  if (locked.preview.alreadyRefunded) throw new RefundRollbackError('ALREADY_REFUNDED');
  if (!locked.preview.canRefund || !locked.settling) throw new RefundRollbackError('NOT_REFUNDABLE');
  if (locked.preview.amountMinor !== input.expectedAmountMinor) {
    throw new RefundRollbackError({ code: 'AMOUNT_CHANGED', latestAmountMinor: locked.preview.amountMinor });
  }
  const dayMetaById = await loadRefundDayMetaMap(tdb, days);
  const ctx = buildAdminRefundContext(ref, locked, dayMetaById);
  const res = await executeRefundLockedOrderTx(tdb, ctx, {
    orderId: input.orderId,
    reason: 'admin',
    refundKey: `admin_order:${input.orderId}`,
    note: `[by ${verifiedActor.id}] ${input.note}`,
    actorId: verifiedActor.id,
  });
  if (res.skipped) throw new RefundRollbackError('ALREADY_REFUNDED');
  await recordAudit(tdb, {
    actorId: verifiedActor.id, action: 'order.refund', entity: 'order', entityId: String(input.orderId),
    before: { status: locked.orderRow.status },
    after: { refundId: res.refundId, refundMinor: res.refundMinor, currency: locked.orderRow.currency, note: input.note },
  });
  return {
    orderId: input.orderId, refundId: res.refundId, refundMinor: res.refundMinor,
    currency: locked.orderRow.currency, alreadyRefunded: false,
  };
}

export async function adminRefundOrder(
  db: Db,
  actor: Viewer | null,
  input: { orderId: number; expectedAmountMinor: number; note: string },
): Promise<Result<AdminRefundOrderResult, AdminRefundOrderError>> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;
  if (preAuth.value.isDemo === true && isPgId(input.orderId)) {
    const [ref] = await queryRows<{ is_demo: boolean }>(
      db,
      sql`SELECT is_demo FROM orders WHERE id = ${input.orderId}`,
    );
    if (
      ref &&
      checkDemoAdminAction(preAuth.value, 'refundOrderAction', { targetIsDemo: Boolean(ref.is_demo) }) !== 'ALLOW'
    ) {
      return { ok: false, error: 'DEMO_READ_ONLY' };
    }
  }
  const trimmedNote = input.note.trim();
  if (trimmedNote.length === 0) return { ok: false, error: 'NOTE_REQUIRED' };
  if (trimmedNote.length > MAX_NOTE_LENGTH) return { ok: false, error: 'NOTE_TOO_LONG' };
  if (!isPgId(input.orderId)) return { ok: false, error: 'NOT_FOUND' };
  try {
    const value = await db.transaction((tx) =>
      runAdminRefundTx(tx as unknown as Db, preAuth.value, {
        orderId: input.orderId, expectedAmountMinor: input.expectedAmountMinor, note: trimmedNote,
      }),
    );
    await closePendingResaleOrdersOfSeller(db, input.orderId);
    return { ok: true, value };
  } catch (err) {
    if (err instanceof RefundRollbackError) return { ok: false, error: err.payload };
    throw err;
  }
}
