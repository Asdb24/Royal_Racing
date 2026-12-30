import { and, eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { orderAddOns, orders, refunds, seatClaims, tickets } from '@/db/schema';
import { enqueueAdvanceWaitlistForPairs } from '@/modules/booking';
import { issueAdjustment } from '@/modules/invoicing';
import { enqueue } from '@/modules/outbox';
import {
  CancelRollback,
  buildCancellationQuote,
  lockTicketCancelContext,
  type CancelTicketError,
  type TicketCancelContext,
} from './cancel-context';

export type { CancelTicketError };
export type CancelResult<T, E> = { ok: true; value: T } | { ok: false; error: E };
export type CancelTicketStep =
  | 'after_lock' | 'after_ticket_cancel' | 'after_claim_delete'
  | 'after_refund_insert' | 'after_adjustment_issue' | 'after_outbox_enqueue';

export interface CancelTicketInput { userId: string; ticketCode: string; expectedAmountMinor: number; }
export interface CancelTicketHooks { onStep?: (step: CancelTicketStep) => void | Promise<void>; }

async function recordRefundAndAdjustment(
  tdb: Db, ctx: TicketCancelContext, quote: ReturnType<typeof buildCancellationQuote>,
  paymentStatus: 'partially_refunded' | 'refunded', hooks?: CancelTicketHooks,
): Promise<number | null> {
  if (quote.totalRefund <= 0) return null;
  const [ref] = await tdb.insert(refunds).values({
    paymentId: ctx.succeededPaymentId, orderId: ctx.orderId, amountMinor: quote.totalRefund,
    reason: 'customer', note: `Customer cancelled ticket ${ctx.targetTicket.code} (${quote.bps / 100}%).`,
    key: `ticket_cancel:${ctx.targetTicket.id}`, status: 'queued', attempt: 1,
  }).returning({ id: refunds.id });
  const refundId = ref!.id;
  await hooks?.onStep?.('after_refund_insert');
  const pct = `${quote.bps / 100}%`;
  const adjustment = await issueAdjustment(tdb, refundId, {
    reason: {
      en: `Customer cancelled ticket ${ctx.targetTicket.code} (${pct} refund).`,
      ja: `チケット${ctx.targetTicket.code}のキャンセル（${pct}返金）。`,
      vi: `Khách hàng huỷ vé ${ctx.targetTicket.code} (hoàn ${pct}).`,
    },
    lines: quote.lines, amountMinor: quote.totalRefund, paymentStatus, issuedAt: ctx.now,
  });
  await hooks?.onStep?.('after_adjustment_issue');
  await enqueue(tdb, { kind: 'send_refund', payload: { refundId, attempt: 1 }, dedupeKey: `send_refund:${refundId}:1` });
  return adjustment.id;
}

async function runCancelTicketTx(tdb: Db, input: CancelTicketInput, hooks?: CancelTicketHooks): Promise<{ refundMinor: number }> {
  const ctx = await lockTicketCancelContext(tdb, input.ticketCode, input.userId);
  await hooks?.onStep?.('after_lock');
  if (ctx.targetTicket.status === 'cancelled') throw new CancelRollback('ALREADY_CANCELLED');
  if (ctx.raceDayStatus === 'cancelled') throw new CancelRollback('RACE_DAY_CANCELLED');
  if (ctx.targetTicket.holderId !== input.userId) throw new CancelRollback('TICKET_TRANSFERRED');
  if (ctx.activePendingTransferId !== null) throw new CancelRollback('TRANSFER_PENDING');
  if (ctx.isTargetOnResale) throw new CancelRollback('TICKET_ON_RESALE');
  if (ctx.activeAddOns.length > 0 && ctx.otherActiveCount > 0 && ctx.otherActiveNonListedCount === 0) {
    throw new CancelRollback('LAST_TICKET_WITH_ADD_ONS');
  }
  if (ctx.targetTicket.status === 'used') throw new CancelRollback('ALREADY_USED');
  if (ctx.raceDayStatus === 'finished') throw new CancelRollback('TOO_LATE');

  const quote = buildCancellationQuote(ctx);
  if (quote.totalRefund !== input.expectedAmountMinor) throw new CancelRollback('AMOUNT_CHANGED');
  if (ctx.alreadyRefundedMinor + quote.totalRefund > ctx.collectedMinor) {
    throw new Error('Refund invariant violation: total refunds would exceed collected payments');
  }

  await tdb.update(tickets).set({ status: 'cancelled', cancelledAt: ctx.now }).where(eq(tickets.id, ctx.targetTicket.id));
  await hooks?.onStep?.('after_ticket_cancel');
  await tdb.delete(seatClaims).where(and(eq(seatClaims.raceDayId, ctx.raceDayId), eq(seatClaims.seatId, ctx.targetTicket.seatId), eq(seatClaims.orderId, ctx.orderId)));
  await enqueueAdvanceWaitlistForPairs(tdb, [{ raceDayId: ctx.raceDayId, standId: ctx.targetTicket.standId }], { reason: 'ticket_cancel', refId: ctx.targetTicket.id, isDemo: ctx.orderIsDemo });
  if (quote.cancelAddOns) {
    for (const ao of ctx.activeAddOns) {
      await tdb.update(orderAddOns).set({ cancelledAt: ctx.now }).where(eq(orderAddOns.id, ao.id));
    }
  }
  await hooks?.onStep?.('after_claim_delete');

  const paymentStatus = ctx.otherActiveCount === 0 ? 'refunded' : 'partially_refunded';
  // With nothing to pay back the money stays where it is, and so does the order's payment status.
  if (quote.totalRefund > 0) await tdb.update(orders).set({ status: paymentStatus }).where(eq(orders.id, ctx.orderId));
  const adjustmentId = await recordRefundAndAdjustment(tdb, ctx, quote, paymentStatus, hooks);
  await enqueue(tdb, {
    kind: 'ticket_cancelled_mail',
    payload: { orderId: ctx.orderId, ticketCode: ctx.targetTicket.code, refundMinor: quote.totalRefund, currency: ctx.currency, adjustmentId },
    dedupeKey: `ticket_cancelled_mail:${ctx.targetTicket.id}`,
  });
  await hooks?.onStep?.('after_outbox_enqueue');
  return { refundMinor: quote.totalRefund };
}

export async function cancelTicket(
  db: Db, input: CancelTicketInput, hooks?: CancelTicketHooks,
): Promise<CancelResult<{ refundMinor: number }, CancelTicketError>> {
  try {
    return { ok: true, value: await db.transaction((tx) => runCancelTicketTx(tx as unknown as Db, input, hooks)) };
  } catch (err) {
    if (err instanceof CancelRollback) return { ok: false, error: err.code };
    throw err;
  }
}
