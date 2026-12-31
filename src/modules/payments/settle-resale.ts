import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { payments } from '@/db/schema';
import { evaluateRaceDayOpen, getLimits, type BookingLimits } from '@/modules/booking';
import { issueInvoice } from '@/modules/invoicing';
import { issueTicketsForOrder } from '@/modules/tickets';
import type { PaymentEvent, SettleHooks, SettleOutcome } from './events';
import { recordRefundOutcome } from './settle-late';
import { acquireResaleSettleLocks, type ResaleSettleContext, type ResaleSettleRef } from './settle-resale-locks';
import { issueSellerResaleRefundAndMail, releaseListingIfHeldByBuyer } from './settle-resale-refund';

async function buyerWithinDailyLimitForLateResale(
  tdb: Db,
  buyerId: string,
  orderBId: number,
  raceDayId: number,
  now: Date,
  ticketsPerDay: number,
): Promise<boolean> {
  const nowIso = now.toISOString();
  const [row] = await queryRows<{ c: number }>(
    tdb,
    sql`
      SELECT (
        (SELECT count(*)::int FROM seat_claims
          WHERE user_id = ${buyerId} AND race_day_id = ${raceDayId}
            AND (order_id IS NULL OR order_id <> ${orderBId})
            AND (state = 'sold' OR expires_at > ${nowIso}::timestamptz))
        +
        (SELECT count(*)::int FROM resale_listings rl
          JOIN orders o2 ON o2.id = rl.held_by_order_id
          WHERE o2.user_id = ${buyerId} AND rl.race_day_id = ${raceDayId}
            AND o2.id <> ${orderBId}
            AND rl.status = 'held' AND rl.hold_expires_at > ${nowIso}::timestamptz
            AND o2.status = 'pending')
      ) AS c
    `,
  );
  return Number(row?.c ?? 0) + 1 <= ticketsPerDay;
}

async function checkResaleFulfillable(
  tdb: Db,
  ctx: ResaleSettleContext,
  limits: BookingLimits,
): Promise<'ON_TIME' | 'LATE' | 'UNAVAILABLE'> {
  const { listing, orderB, orderS, ticketOld, settlingS, day, now } = ctx;
  const realmsMatch =
    ctx.buyerExists && ctx.sellerExists &&
    ctx.buyerIsDemo === orderB.isDemo && ctx.sellerIsDemo === listing.isDemo &&
    orderB.isDemo === listing.isDemo && orderS.isDemo === listing.isDemo;
  if (!realmsMatch || evaluateRaceDayOpen(day, now, limits) !== 'OPEN') return 'UNAVAILABLE';
  if (!listing.sellerUserId || listing.sellerUserId === orderB.userId) return 'UNAVAILABLE';
  if (orderS.status !== 'paid' && orderS.status !== 'partially_refunded') return 'UNAVAILABLE';
  if (!settlingS || settlingS.refundedMinor + listing.askPriceMinor > settlingS.amountMinor) return 'UNAVAILABLE';
  if (!ticketOld || ticketOld.status !== 'valid' || ticketOld.holderId !== listing.sellerUserId) return 'UNAVAILABLE';
  if (ctx.hasActivePendingTransfer) return 'UNAVAILABLE';
  const stillHeldForBuyer = listing.status === 'held' && listing.heldByOrderId === orderB.id;
  if (orderB.status === 'pending' && orderB.expiresAt.getTime() > now.getTime() && stillHeldForBuyer) return 'ON_TIME';
  // The hold may have run out before the sweep put the ticket back on the market: it is still free for this buyer.
  if ((listing.status === 'listed' || stillHeldForBuyer) && orderB.userId) {
    return (await buyerWithinDailyLimitForLateResale(tdb, orderB.userId, orderB.id, listing.raceDayId, now, limits.ticketsPerDay)) ? 'LATE' : 'UNAVAILABLE';
  }
  return 'UNAVAILABLE';
}

async function executeAtomicResaleSettlement(
  tdb: Db,
  ctx: ResaleSettleContext,
  mode: 'ON_TIME' | 'LATE',
  hooks?: SettleHooks,
): Promise<'PAID' | 'PAID_LATE'> {
  const { listing, orderB, orderS, ticketOld, now } = ctx;
  const nowIso = now.toISOString();
  await tdb.execute(sql`UPDATE tickets SET status = 'cancelled'::ticket_status, cancelled_at = ${nowIso}::timestamptz WHERE id = ${ticketOld!.id}`);
  const claimed = await queryRows<{ seat_id: number }>(
    tdb,
    sql`
      UPDATE seat_claims SET user_id = ${orderB.userId!}, order_id = ${orderB.id}, state = 'sold'::seat_claim_state, expires_at = NULL
      WHERE race_day_id = ${listing.raceDayId} AND seat_id = ${listing.seatId} AND order_id = ${orderS.id}
      RETURNING seat_id
    `,
  );
  if (claimed.length !== 1) throw new Error(`Resale settle invariant failed: expected 1 updated seat_claim for listing=${listing.id}, got ${claimed.length}`);
  const [itemB] = await queryRows<{ id: number }>(tdb, sql`SELECT id FROM order_items WHERE order_id = ${orderB.id} AND seat_id = ${listing.seatId} LIMIT 1`);
  if (!itemB) throw new Error(`Resale settle invariant failed: missing order_item for order=${orderB.id}, seat=${listing.seatId}`);

  await hooks?.onStep?.('after_claims_update');
  await tdb.execute(sql`UPDATE orders SET status = 'paid'::order_status WHERE id = ${orderB.id}`);
  await issueTicketsForOrder(tdb, { orderId: orderB.id, holderId: orderB.userId!, items: [{ orderItemId: Number(itemB.id), raceDayId: listing.raceDayId, seatId: listing.seatId }] });
  await hooks?.onStep?.('after_tickets_issue');
  const buyerInvoice = await issueInvoice(tdb, orderB.id, { paymentId: ctx.targetPayment.id, issuedAt: now });
  await hooks?.onStep?.('after_invoice_issue');
  await tdb.execute(sql`
    UPDATE resale_listings
    SET status = 'sold'::resale_listing_status, sold_to_order_id = ${orderB.id},
        sold_at = ${nowIso}::timestamptz, held_by_order_id = NULL, hold_expires_at = NULL, resolved_at = ${nowIso}::timestamptz
    WHERE id = ${listing.id}
  `);
  await issueSellerResaleRefundAndMail(tdb, ctx, buyerInvoice.id);
  await hooks?.onStep?.('after_outbox_enqueue');
  return mode === 'LATE' ? 'PAID_LATE' : 'PAID';
}

async function resolveRefundOutcomeIfBlocked(
  tdb: Db,
  ctx: ResaleSettleContext,
  event: Extract<PaymentEvent, { type: 'succeeded' }>,
  limits: BookingLimits,
  hooks?: SettleHooks,
): Promise<'REFUNDED' | null> {
  const refundBase = {
    orderId: ctx.orderB.id, userId: ctx.orderB.userId, paymentId: ctx.targetPayment.id,
    amountMinor: event.amountMinor, currency: event.currency, releaseHeldClaims: false, isDemo: ctx.orderB.isDemo,
  };
  if (event.amountMinor !== ctx.orderB.totalMinor || event.currency !== ctx.orderB.currency) {
    const close = !ctx.hasOtherOpenPayment && (ctx.orderB.status === 'pending' || ctx.orderB.status === 'expired');
    if (close) await releaseListingIfHeldByBuyer(tdb, ctx, limits);
    return recordRefundOutcome(tdb, { ...refundBase, reason: 'amount_mismatch', refundKey: `mismatch:${ctx.targetPayment.id}`, note: 'Collected amount or currency did not match order total.', nextOrderStatus: close ? 'refunded' : undefined, sendLateMail: ctx.buyerExists, lateMailReason: 'amount_mismatch' }, hooks);
  }
  if (ctx.orderB.status === 'paid' || ctx.orderB.status === 'partially_refunded' || ctx.orderB.status === 'refunded') {
    return recordRefundOutcome(tdb, { ...refundBase, reason: 'late_payment', refundKey: `dup_pay:${ctx.targetPayment.id}`, note: 'Duplicate payment received for an already settled order.', sendLateMail: ctx.buyerExists, lateMailReason: 'duplicate_payment' }, hooks);
  }
  if (ctx.orderB.status === 'cancelled') {
    await releaseListingIfHeldByBuyer(tdb, ctx, limits);
    return recordRefundOutcome(tdb, { ...refundBase, reason: 'late_payment', refundKey: `late:${ctx.targetPayment.id}`, note: 'Payment could not be fulfilled: order_cancelled.', nextOrderStatus: 'cancelled', sendLateMail: ctx.buyerExists, lateMailReason: 'order_cancelled' }, hooks);
  }
  if (!ctx.buyerExists || !ctx.orderB.userId) {
    await releaseListingIfHeldByBuyer(tdb, ctx, limits);
    return recordRefundOutcome(tdb, { ...refundBase, reason: 'late_payment', refundKey: `late:${ctx.targetPayment.id}`, note: 'Payment could not be fulfilled: account_deleted.', nextOrderStatus: 'refunded', sendLateMail: false, lateMailReason: 'account_deleted' }, hooks);
  }
  return null;
}

async function handleResaleSucceeded(
  tdb: Db,
  ctx: ResaleSettleContext,
  event: Extract<PaymentEvent, { type: 'succeeded' }>,
  hooks?: SettleHooks,
): Promise<SettleOutcome> {
  const limits = await getLimits(tdb);
  await tdb.update(payments).set({
    status: 'succeeded', chargeRef: event.chargeRef, paidAt: event.paidAt,
    cardBrand: event.cardBrand ?? null, cardLast4: event.cardLast4 ?? null,
    amountMinor: event.amountMinor, currency: event.currency,
  }).where(eq(payments.id, ctx.targetPayment.id));
  await hooks?.onStep?.('after_payment_update');
  const blocked = await resolveRefundOutcomeIfBlocked(tdb, ctx, event, limits, hooks);
  if (blocked) return blocked;
  const mode = await checkResaleFulfillable(tdb, ctx, limits);
  if (mode === 'UNAVAILABLE') {
    await releaseListingIfHeldByBuyer(tdb, ctx, limits);
    return recordRefundOutcome(tdb, {
      orderId: ctx.orderB.id, userId: ctx.orderB.userId, paymentId: ctx.targetPayment.id,
      amountMinor: event.amountMinor, currency: event.currency, releaseHeldClaims: false, isDemo: ctx.orderB.isDemo,
      reason: 'late_payment', refundKey: `late:${ctx.targetPayment.id}`,
      note: 'Resale ticket is no longer available.', nextOrderStatus: 'refunded',
      sendLateMail: true, lateMailReason: 'resale_unavailable',
    }, hooks);
  }
  return executeAtomicResaleSettlement(tdb, ctx, mode, hooks);
}

export async function settleResalePaymentTx(
  tdb: Db,
  ref: ResaleSettleRef,
  event: PaymentEvent,
  hooks?: SettleHooks,
): Promise<SettleOutcome> {
  const ctx = await acquireResaleSettleLocks(tdb, ref);
  if (!ctx) {
    await tdb.execute(sql`DELETE FROM payment_events WHERE gateway = ${event.gateway}::payment_gateway AND event_id = ${event.eventId}`);
    return 'UNKNOWN_PAYMENT';
  }
  await hooks?.onStep?.('after_lock');
  if (ctx.targetPayment.status === 'succeeded') return 'DUPLICATE';
  if (event.type === 'succeeded') return handleResaleSucceeded(tdb, ctx, event, hooks);
  if (ctx.targetPayment.status !== 'open') return 'DUPLICATE';
  await tdb.update(payments).set({ status: event.type }).where(eq(payments.id, ctx.targetPayment.id));
  await hooks?.onStep?.('after_payment_update');
  return event.type === 'declined' ? 'DECLINED' : 'EXPIRED';
}
