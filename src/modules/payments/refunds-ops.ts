import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { orderAddOns, orders, refunds, seatClaims, tickets } from '@/db/schema';
import { enqueueAdvanceWaitlistForPairs } from '@/modules/booking';
import { issueAdjustment, type InvoiceLine, type LocalizedText } from '@/modules/invoicing';
import { enqueue } from '@/modules/outbox';
import {
  applyRefundWebhookEvent,
  dispatchRefundToGateway,
  formatRefundIdempotencyKey,
  type RefundWebhookOutcome,
} from './refund-dispatch';
import {
  buildRefundTicketLine,
  loadRefundDayMetaMap,
  lockRefundDaysAndPackage,
  lockRefundInventory,
  lockRefundOrderContext,
  lockRefundUsers,
  lockResaleListingsForOrder,
  lockTicketTransfersForOrder,
  preReadOrderForRefund,
  type RefundActiveAddOn,
  type RefundActiveTicket,
  type RefundDayMeta,
  type RefundLoadContext,
  type RefundOrderPreRead,
  type RefundOrderTarget,
  type RefundPendingTransfer,
  type RefundTxResult,
} from './refund-lock';

export {
  applyRefundWebhookEvent,
  dispatchRefundToGateway,
  formatRefundIdempotencyKey,
  loadRefundDayMetaMap,
  lockRefundDaysAndPackage,
  lockRefundInventory,
  lockRefundUsers,
  lockResaleListingsForOrder,
  lockTicketTransfersForOrder,
  preReadOrderForRefund,
  type RefundActiveAddOn,
  type RefundActiveTicket,
  type RefundDayMeta,
  type RefundLoadContext,
  type RefundOrderPreRead,
  type RefundOrderTarget,
  type RefundPendingTransfer,
  type RefundTxResult,
  type RefundWebhookOutcome,
};

function maskTransferredCode(code: string): string {
  if (code.length <= 5) return code.slice(0, 1) + '•'.repeat(Math.max(0, code.length - 1));
  return `${code[0]}${'•'.repeat(code.length - 5)}${code.slice(-4)}`;
}

async function applyFullOrderCancellation(
  tdb: Db,
  ctx: RefundLoadContext,
): Promise<{ lines: InvoiceLine[]; totalRefund: number }> {
  const lines: InvoiceLine[] = [];
  let totalRefund = 0;
  for (const t of ctx.activeTickets) {
    totalRefund += Number(t.price_minor);
    lines.push(buildRefundTicketLine(ctx, t));
    await tdb.update(tickets).set(
      t.status === 'used'
        ? { status: 'cancelled', cancelledAt: ctx.now, usedAt: t.used_at ? new Date(t.used_at) : ctx.now }
        : { status: 'cancelled', cancelledAt: ctx.now },
    ).where(eq(tickets.id, Number(t.id)));
    await tdb.delete(seatClaims).where(
      and(
        eq(seatClaims.raceDayId, Number(t.race_day_id)),
        eq(seatClaims.seatId, Number(t.seat_id)),
        eq(seatClaims.orderId, ctx.orderId),
        eq(seatClaims.state, 'sold'),
      ),
    );
  }
  for (const ao of ctx.activeAddOns) {
    const amt = Number(ao.unit_minor) * Number(ao.quantity);
    totalRefund += amt;
    const dayMeta = ctx.dayMetaById.get(Number(ao.race_day_id));
    lines.push({
      kind: 'add_on', addOnKind: ao.kind, name: { en: ao.name_en, ja: ao.name_ja, vi: ao.name_vi },
      venueName: dayMeta?.venueName ?? ctx.venueName,
      raceDate: dayMeta?.onDate ?? ao.on_date ?? ctx.onDate,
      unitMinor: -amt, quantity: 1, totalMinor: -amt,
    });
    await tdb.update(orderAddOns).set({ cancelledAt: ctx.now }).where(eq(orderAddOns.id, Number(ao.id)));
  }
  for (const tr of ctx.pendingTransfers) {
    await tdb.execute(sql`
      UPDATE ticket_transfers
      SET status = 'cancelled_by_system'::ticket_transfer_status, resolved_at = ${ctx.now}
      WHERE id = ${tr.id} AND status = 'pending'
    `);
    await tdb.execute(sql`
      UPDATE outbox
      SET payload = payload - 'sealedToken'
      WHERE kind = 'transfer_invite_mail'::outbox_kind
        AND (payload->>'transferId') = ${String(tr.id)}
    `);
  }
  const listingIds = ctx.activeResaleListingIds ?? [];
  if (listingIds.length > 0) {
    await tdb.execute(sql`
      UPDATE resale_listings
      SET status = 'cancelled_by_system'::resale_listing_status,
          held_by_order_id = NULL, hold_expires_at = NULL,
          resolved_at = ${ctx.now.toISOString()}::timestamptz
      WHERE id = ANY(${sql.param(listingIds)}::int[]) AND status IN ('listed', 'held')
    `);
  }
  return { lines, totalRefund };
}

async function enqueueTransferCancelMails(
  tdb: Db,
  ctx: RefundLoadContext,
  target: RefundOrderTarget,
): Promise<void> {
  for (const t of ctx.activeTickets) {
    if (t.holder_id !== null && t.holder_id !== ctx.userId) {
      await enqueue(tdb, {
        kind: 'transfer_cancelled_mail',
        payload: {
          reason: target.reason,
          ticketId: Number(t.id),
          orderId: ctx.orderId,
          holderId: t.holder_id,
          recipient: 'holder',
        },
        dedupeKey: `transfer_cancelled_mail:${target.refundKey}:holder:${t.id}`,
      });
    }
  }
  for (const tr of ctx.pendingTransfers) {
    await enqueue(tdb, {
      kind: 'transfer_cancelled_mail',
      payload: {
        reason: target.reason,
        transferId: tr.id,
        orderId: ctx.orderId,
        toEmail: tr.to_email,
        recipient: 'pending_recipient',
      },
      dedupeKey: `transfer_cancelled_mail:${target.refundKey}:pending:${tr.id}`,
    });
  }
}

/**
 * Executes refund writes on an already-locked context (steps 1..12 held).
 * Never acquires locks on steps 1..5 inside this function.
 */
export async function executeRefundLockedOrderTx(
  tdb: Db,
  ctx: RefundLoadContext,
  target: RefundOrderTarget,
): Promise<RefundTxResult> {
  const { lines, totalRefund } = await applyFullOrderCancellation(tdb, ctx);
  if (ctx.paymentAlreadyRefundedMinor + totalRefund > ctx.paymentAmountMinor) {
    throw new Error('Refund invariant violation: total refunds would exceed payment amount');
  }
  const nextStatus = (ctx.hasRemainingActiveItems || ctx.hasRemainingUsedTickets) ? 'partially_refunded' : 'refunded';
  await tdb.update(orders).set({ status: nextStatus }).where(eq(orders.id, ctx.orderId));
  const [inserted] = await tdb.insert(refunds).values({
    paymentId: ctx.succeededPaymentId, orderId: ctx.orderId, amountMinor: totalRefund,
    reason: target.reason, note: target.note, key: target.refundKey, status: 'queued', attempt: 1,
  }).returning({ id: refunds.id });
  const refundId = inserted!.id;
  const reasonText: LocalizedText = target.reason === 'race_day_cancelled'
    ? { en: 'Race day cancelled by organiser (100% refund).', ja: '主催者都合による開催中止（全額返金）。', vi: 'Ban tổ chức huỷ ngày đua (hoàn 100%).' }
    : { en: 'Full refund issued by Royal Racing.', ja: 'Royal Racingによる全額返金。', vi: 'Royal Racing hoàn lại toàn bộ tiền.' };
  const adjustment = await issueAdjustment(tdb, refundId, {
    reason: reasonText, lines, amountMinor: totalRefund, paymentStatus: nextStatus, issuedAt: ctx.now,
  });
  await enqueue(tdb, { kind: 'send_refund', payload: { refundId, attempt: 1 }, dedupeKey: `send_refund:${refundId}:1` });
  if (target.reason === 'admin') {
    await enqueueAdvanceWaitlistForPairs(
      tdb,
      ctx.activeTickets.map((t) => ({ raceDayId: Number(t.race_day_id), standId: Number(t.stand_id) })),
      { reason: 'refund', refId: refundId, isDemo: ctx.isDemo === true },
    );
  }
  if (ctx.userId) {
    const ticketCodes = ctx.activeTickets.map((t) => (t.holder_id === ctx.userId ? t.code : maskTransferredCode(t.code)));
    await enqueue(tdb, {
      kind: 'ticket_cancelled_mail',
      payload: {
        orderId: ctx.orderId, ticketCode: ticketCodes.join(', '), ticketCodes,
        refundMinor: totalRefund, currency: ctx.currency, adjustmentId: adjustment.id,
      },
      dedupeKey: `ticket_cancelled_mail:${target.refundKey}`,
    });
  }
  await enqueueTransferCancelMails(tdb, ctx, target);
  return { refundId, refundMinor: totalRefund, skipped: false };
}

export async function refundRemainingOrderTx(tdb: Db, target: RefundOrderTarget): Promise<RefundTxResult> {
  const ctx = await lockRefundOrderContext(tdb, target);
  if ('skipped' in ctx) return { refundId: ctx.refundId, refundMinor: 0, skipped: true, authError: ctx.authError };
  return executeRefundLockedOrderTx(tdb, ctx, target);
}
