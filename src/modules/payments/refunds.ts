import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { orders } from '@/db/schema';
import { requireActor } from '@/modules/access';
import type { Viewer } from '@/modules/identity';
import {
  cancelRaceDay,
  reconcileCancelledRaceDay,
  type CancelledRaceDaySummary,
  type CancelRaceDayHooks,
  type CancelRaceDayResult,
} from './cancel-race-day';
import { closePendingResaleOrdersOfSeller } from './cancel-race-day-pending';
import {
  findFailedRefundPage,
  listFailedRefunds,
  countFailedRefunds,
  listFailedRefundsPage,
  type FailedRefundPageResult,
  type FailedRefundView,
} from './failed-refunds';
import {
  retryFailedRefund,
  type RefundRetryChange,
  type RetryFailedRefundError,
  type RetryFailedRefundResult,
} from './refund-retry';
import {
  applyRefundWebhookEvent,
  dispatchRefundToGateway,
  executeRefundLockedOrderTx,
  loadRefundDayMetaMap,
  lockRefundDaysAndPackage,
  lockRefundInventory,
  lockRefundUsers,
  lockResaleListingsForOrder,
  lockTicketTransfersForOrder,
  preReadOrderForRefund,
  refundRemainingOrderTx,
  type RefundActiveAddOn,
  type RefundActiveTicket,
  type RefundDayMeta,
  type RefundLoadContext,
  type RefundOrderPreRead,
  type RefundOrderTarget,
  type RefundPendingTransfer,
  type RefundTxResult,
  type RefundWebhookOutcome,
} from './refunds-ops';

export {
  applyRefundWebhookEvent,
  cancelRaceDay,
  dispatchRefundToGateway,
  executeRefundLockedOrderTx,
  findFailedRefundPage,
  listFailedRefunds,
  countFailedRefunds,
  listFailedRefundsPage,
  loadRefundDayMetaMap,
  lockRefundDaysAndPackage,
  lockRefundInventory,
  lockRefundUsers,
  lockResaleListingsForOrder,
  lockTicketTransfersForOrder,
  preReadOrderForRefund,
  reconcileCancelledRaceDay,
  retryFailedRefund,
  type CancelledRaceDaySummary,
  type CancelRaceDayHooks,
  type CancelRaceDayResult,
  type FailedRefundPageResult,
  type FailedRefundView,
  type RefundActiveAddOn,
  type RefundActiveTicket,
  type RefundDayMeta,
  type RefundLoadContext,
  type RefundOrderPreRead,
  type RefundOrderTarget,
  type RefundPendingTransfer,
  type RefundRetryChange,
  type RefundTxResult,
  type RefundWebhookOutcome,
  type RetryFailedRefundError,
  type RetryFailedRefundResult,
};

export type RefundOrderResult =
  | { ok: true; value: { refundMinor: number; refundId: number | null; alreadyRefunded: boolean } }
  | { ok: false; error: 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND' | 'NOTE_REQUIRED' | 'NOT_REFUNDABLE' };

export async function refundOrder(
  db: Db,
  actor: Viewer | null,
  input: { orderId: number; note: string },
): Promise<RefundOrderResult> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;
  const note = input.note.trim();
  if (note.length === 0) return { ok: false, error: 'NOTE_REQUIRED' };

  const exists = await db.select({ id: orders.id }).from(orders).where(eq(orders.id, input.orderId));
  if (exists.length === 0) return { ok: false, error: 'NOT_FOUND' };

  const res = await db.transaction((tx) =>
    refundRemainingOrderTx(tx as unknown as Db, {
      orderId: input.orderId,
      reason: 'admin',
      refundKey: `admin_order:${input.orderId}`,
      note: `[by ${preAuth.value.id}] ${note}`,
      actorId: preAuth.value.id,
    }),
  );
  if (res.authError) return { ok: false, error: res.authError };
  if (res.skipped && !res.refundId) return { ok: false, error: 'NOT_REFUNDABLE' };
  await closePendingResaleOrdersOfSeller(db, input.orderId);
  return { ok: true, value: { refundMinor: res.refundMinor, refundId: res.refundId, alreadyRefunded: res.skipped } };
}
