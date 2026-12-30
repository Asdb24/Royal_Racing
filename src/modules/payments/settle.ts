import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { paymentEvents, payments } from '@/db/schema';
import {
  evaluateHeldOrderRaceDay,
  evaluateRaceDayOpen,
  getLimits,
  isBallotBlockingRegularSale,
  type BookingLimits,
} from '@/modules/booking';
import type { PaymentEvent, SettleHooks, SettleOutcome } from './events';
import {
  handleBallotUniqueConflictTx,
  isBallotPaidUniqueConflict,
  resolveUnpaidAutoRefundOrderStatus,
} from './settle-ballot-conflict';
import {
  checkLateReclaimEligibility,
  finalizePaidOrder,
  recordRefundOutcome,
} from './settle-late';
import { acquireSettleLocks, type SettleLockContext } from './settle-locks';
import { settleResalePaymentTx } from './settle-resale';

function buildLateRefundInput(
  ctx: SettleLockContext,
  event: Extract<PaymentEvent, { type: 'succeeded' }>,
  note: string,
  lateMailReason: string,
  openRaceDayIds: readonly number[],
) {
  return {
    orderId: ctx.order.id,
    userId: ctx.order.userId,
    paymentId: ctx.targetPayment.id,
    amountMinor: event.amountMinor,
    currency: event.currency,
    reason: 'late_payment' as const,
    refundKey: `late:${ctx.targetPayment.id}`,
    note,
    nextOrderStatus: resolveUnpaidAutoRefundOrderStatus(ctx.order),
    releaseHeldClaims: true,
    openRaceDayIds,
    isDemo: ctx.order.isDemo,
    sendLateMail: lateMailReason !== 'account_deleted',
    lateMailReason,
  };
}

function ballotIneligibleReason(ctx: SettleLockContext): string | null {
  if (ctx.order.lotteryEntryId === null) return null;
  if (!ctx.lotteryEntry || ctx.lotteryEntry.status === 'cancelled' || ctx.lottery?.status === 'cancelled') {
    return 'ballot_cancelled';
  }
  if (ctx.lotteryEntry.status === 'claimed') {
    return 'ballot_already_claimed';
  }
  const nowMs = ctx.now.getTime();
  const entryExpired =
    ctx.lotteryEntry.status !== 'won' ||
    !ctx.lotteryEntry.claimExpiresAt ||
    ctx.lotteryEntry.claimExpiresAt.getTime() <= nowMs;
  const lotteryExpired =
    !ctx.lottery ||
    ctx.lottery.status !== 'claim_window' ||
    !ctx.lottery.claimEndsAt ||
    ctx.lottery.claimEndsAt.getTime() <= nowMs;
  return entryExpired || lotteryExpired ? 'ballot_window_expired' : null;
}

async function resolveRefundIfIneligible(
  tdb: Db,
  ctx: SettleLockContext,
  event: Extract<PaymentEvent, { type: 'succeeded' }>,
  limits: BookingLimits,
  openDays: readonly number[],
  hooks?: SettleHooks,
): Promise<'REFUNDED' | 'PAID' | 'PAID_LATE'> {
  const { order, targetPayment, items, now } = ctx;
  const hardReason =
    order.status === 'cancelled' ? 'order_cancelled'
    : !ctx.userExists || !order.userId ? 'account_deleted'
    : ballotIneligibleReason(ctx);
  if (hardReason) {
    return recordRefundOutcome(tdb, buildLateRefundInput(ctx, event, `Payment could not be fulfilled: ${hardReason}.`, hardReason, openDays), hooks);
  }
  const onTimeHeld =
    order.status === 'pending' && order.expiresAt.getTime() > now.getTime() &&
    Number((await queryRows<{ c: number }>(
      tdb,
      sql`SELECT count(*)::int AS c FROM seat_claims WHERE order_id = ${order.id} AND state = 'held'`,
    ))[0]!.c) === items.length;
  if (onTimeHeld) {
    if (order.packageId !== null && ctx.pkgStatus === 'cancelled') {
      return recordRefundOutcome(tdb, buildLateRefundInput(ctx, event, 'Payment could not be fulfilled: package_cancelled.', 'package_cancelled', openDays), hooks);
    }
    if (ctx.days.length !== ctx.dayIds.length || ctx.days.some((d) => evaluateHeldOrderRaceDay(d, now) !== 'OPEN')) {
      return recordRefundOutcome(tdb, buildLateRefundInput(ctx, event, 'Payment could not be fulfilled: sales_closed.', 'sales_closed', openDays), hooks);
    }
    return finalizePaidOrder(tdb, {
      orderId: order.id, userId: order.userId!,
      paymentId: targetPayment.id, items, late: false, now, lotteryEntryId: order.lotteryEntryId, hooks,
    });
  }
  const lateReason =
    order.packageId !== null && ctx.pkgStatus !== 'on_sale'
      ? (ctx.pkgStatus === 'cancelled' ? 'package_cancelled' : 'sales_closed')
    : order.lotteryEntryId === null && ctx.lotteries.some((l) => isBallotBlockingRegularSale(l, now)) ? 'lottery_active'
    : openDays.length !== ctx.dayIds.length ? 'sales_closed'
    : await checkLateReclaimEligibility(tdb, {
        orderId: order.id, userId: order.userId!,
        items, now, ticketsPerDay: limits.ticketsPerDay,
        standPairs: ctx.standPairs, isDemo: order.isDemo,
      });
  if (lateReason) {
    return recordRefundOutcome(tdb, buildLateRefundInput(ctx, event, `Late payment could not reclaim seats: ${lateReason}.`, lateReason, openDays), hooks);
  }
  return finalizePaidOrder(tdb, {
    orderId: order.id, userId: order.userId!,
    paymentId: targetPayment.id, items, late: true, now, lotteryEntryId: order.lotteryEntryId, hooks,
  });
}

async function handleSucceededEvent(
  tdb: Db, ctx: SettleLockContext, event: Extract<PaymentEvent, { type: 'succeeded' }>, hooks?: SettleHooks,
): Promise<SettleOutcome> {
  const { order, targetPayment } = ctx;
  const limits = await getLimits(tdb);
  const openDays = ctx.days.filter((d) => evaluateRaceDayOpen(d, ctx.now, limits) === 'OPEN').map((d) => d.id);
  await tdb.update(payments).set({
    status: 'succeeded', chargeRef: event.chargeRef, paidAt: event.paidAt,
    cardBrand: event.cardBrand ?? null, cardLast4: event.cardLast4 ?? null,
    amountMinor: event.amountMinor, currency: event.currency,
  }).where(eq(payments.id, targetPayment.id));
  await hooks?.onStep?.('after_payment_update');

  if (event.amountMinor !== order.totalMinor || event.currency !== order.currency) {
    console.error(`Payment amount/currency mismatch for order ${order.code}: got ${event.amountMinor} ${event.currency}, expected ${order.totalMinor} ${order.currency}`);
    const shouldCloseOrder = !ctx.hasOtherOpenPayment && (order.status === 'pending' || order.status === 'expired');
    return recordRefundOutcome(tdb, {
      orderId: order.id, userId: order.userId, paymentId: targetPayment.id,
      amountMinor: event.amountMinor, currency: event.currency,
      reason: 'amount_mismatch', refundKey: `mismatch:${targetPayment.id}`,
      note: 'Collected amount or currency did not match order total.',
      nextOrderStatus: shouldCloseOrder ? resolveUnpaidAutoRefundOrderStatus(order) : undefined,
      releaseHeldClaims: shouldCloseOrder, openRaceDayIds: openDays, isDemo: order.isDemo,
      sendLateMail: true, lateMailReason: 'amount_mismatch',
    }, hooks);
  }
  if (order.status === 'paid' || order.status === 'partially_refunded' || order.status === 'refunded') {
    return recordRefundOutcome(tdb, {
      orderId: order.id, userId: order.userId, paymentId: targetPayment.id,
      amountMinor: event.amountMinor, currency: event.currency,
      reason: 'late_payment', refundKey: `dup_pay:${targetPayment.id}`,
      note: 'Duplicate payment received for an already settled order.',
      releaseHeldClaims: false, sendLateMail: true, lateMailReason: 'duplicate_payment',
    }, hooks);
  }
  return resolveRefundIfIneligible(tdb, ctx, event, limits, openDays, hooks);
}

async function runSettleTx(tdb: Db, event: PaymentEvent, hooks?: SettleHooks): Promise<SettleOutcome> {
  const inserted = await tdb.insert(paymentEvents).values({ gateway: event.gateway, eventId: event.eventId, type: event.type }).onConflictDoNothing().returning({ eventId: paymentEvents.eventId });
  if (inserted.length === 0) return 'DUPLICATE';
  await hooks?.onStep?.('after_event_insert');

  const ref = (await queryRows<{ id: number; order_id: number; race_day_id: number; user_id: string | null; resale_listing_id: number | null }>(
    tdb,
    sql`SELECT p.id, p.order_id, o.race_day_id, o.user_id, o.resale_listing_id FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.gateway = ${event.gateway}::payment_gateway AND p.gateway_ref = ${event.gatewayRef}`,
  ))[0];
  if (!ref) {
    await tdb.execute(sql`DELETE FROM payment_events WHERE gateway = ${event.gateway}::payment_gateway AND event_id = ${event.eventId}`);
    return 'UNKNOWN_PAYMENT';
  }
  if (ref.resale_listing_id !== null) {
    return settleResalePaymentTx(tdb, {
      paymentId: Number(ref.id), orderId: Number(ref.order_id), raceDayId: Number(ref.race_day_id),
      buyerUserId: ref.user_id, resaleListingId: Number(ref.resale_listing_id),
    }, event, hooks);
  }
  const ctx = await acquireSettleLocks(tdb, Number(ref.id), Number(ref.order_id), Number(ref.race_day_id), ref.user_id);
  if (!ctx) {
    await tdb.execute(sql`DELETE FROM payment_events WHERE gateway = ${event.gateway}::payment_gateway AND event_id = ${event.eventId}`);
    return 'UNKNOWN_PAYMENT';
  }
  await hooks?.onStep?.('after_lock');
  if (ctx.targetPayment.status === 'succeeded') return 'DUPLICATE';
  if (event.type === 'succeeded') return handleSucceededEvent(tdb, ctx, event, hooks);
  if (ctx.targetPayment.status !== 'open') return 'DUPLICATE';
  await tdb.update(payments).set({ status: event.type }).where(eq(payments.id, ctx.targetPayment.id));
  await hooks?.onStep?.('after_payment_update');
  return event.type === 'declined' ? 'DECLINED' : 'EXPIRED';
}

export async function settlePayment(
  db: Db, event: PaymentEvent, hooks?: SettleHooks,
): Promise<SettleOutcome> {
  try {
    return await db.transaction((tx) => runSettleTx(tx as unknown as Db, event, hooks));
  } catch (err) {
    if (event.type === 'succeeded' && isBallotPaidUniqueConflict(err)) {
      return db.transaction((tx) => handleBallotUniqueConflictTx(tx as unknown as Db, event, hooks));
    }
    throw err;
  }
}
