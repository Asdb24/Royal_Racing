import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { paymentEvents, payments } from '@/db/schema';
import { getLimits } from '@/modules/booking';
import { evaluateHeldOrderRaceDay, evaluateRaceDayOpen, lockRaceDayForShare, type LockedRaceDay } from '@/modules/booking/hold-tx';
import type { Currency, PaymentEvent, SettleHooks, SettleOutcome } from './events';
import {
  checkLateReclaimEligibility,
  finalizePaidOrder,
  recordRefundOutcome,
} from './settle-late';

interface LockedOrderRow {
  id: number;
  code: string;
  userId: string | null;
  raceDayId: number;
  status: 'pending' | 'paid' | 'expired' | 'cancelled' | 'partially_refunded' | 'refunded';
  currency: Currency;
  totalMinor: number;
  expiresAt: Date;
}

interface LockContext {
  day: LockedRaceDay | null;
  userExists: boolean;
  order: LockedOrderRow;
  targetPayment: { id: number; status: 'open' | 'succeeded' | 'declined' | 'expired' };
  hasOtherOpenPayment: boolean;
  items: Array<{ orderItemId: number; seatId: number }>;
  now: Date;
}

async function acquireSettleLocks(
  tdb: Db,
  targetPaymentId: number,
  orderId: number,
  raceDayId: number,
  userId: string | null,
): Promise<LockContext | null> {
  // Canonical lock order: race_days -> users -> orders -> payments -> race_day_add_ons -> seats
  const day = await lockRaceDayForShare(tdb, raceDayId);
  const userExists = userId
    ? (await queryRows<{ id: string }>(tdb, sql`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`)).length > 0
    : false;
  const ordRow = (
    await queryRows<{
      id: number; code: string; user_id: string | null; race_day_id: number;
      status: LockedOrderRow['status']; currency: Currency; total_minor: number; expires_at: Date | string;
    }>(tdb, sql`SELECT id, code, user_id, race_day_id, status, currency, total_minor, expires_at FROM orders WHERE id = ${orderId} FOR UPDATE`)
  )[0];
  if (!ordRow) return null;

  const payRows = await queryRows<{ id: number; status: LockContext['targetPayment']['status'] }>(
    tdb,
    sql`SELECT id, status FROM payments WHERE order_id = ${orderId} ORDER BY id FOR UPDATE`,
  );
  const targetPayment = payRows.find((p) => Number(p.id) === targetPaymentId);
  if (!targetPayment) return null;

  const addOnIds = await queryRows<{ race_day_add_on_id: number }>(
    tdb,
    sql`SELECT race_day_add_on_id FROM order_add_ons WHERE order_id = ${orderId} ORDER BY race_day_add_on_id`,
  );
  if (addOnIds.length > 0) {
    const aoList = sql.join(addOnIds.map((a) => sql`${Number(a.race_day_add_on_id)}::int`), sql`, `);
    await tdb.execute(sql`SELECT id FROM race_day_add_ons WHERE id IN (${aoList}) ORDER BY id FOR UPDATE`);
  }
  const itemRows = await queryRows<{ id: number; seat_id: number }>(
    tdb,
    sql`SELECT id, seat_id FROM order_items WHERE order_id = ${orderId} ORDER BY seat_id`,
  );
  const items = itemRows.map((r) => ({ orderItemId: Number(r.id), seatId: Number(r.seat_id) }));
  if (items.length > 0) {
    const seatList = sql.join(items.map((i) => sql`${i.seatId}::int`), sql`, `);
    await tdb.execute(sql`SELECT id FROM seats WHERE id IN (${seatList}) ORDER BY id FOR NO KEY UPDATE`);
  }
  const now = new Date((await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  return {
    day,
    userExists: userExists && ordRow.user_id !== null,
    order: {
      id: Number(ordRow.id), code: ordRow.code, userId: ordRow.user_id,
      raceDayId: Number(ordRow.race_day_id), status: ordRow.status, currency: ordRow.currency,
      totalMinor: Number(ordRow.total_minor), expiresAt: new Date(ordRow.expires_at),
    },
    targetPayment: { id: Number(targetPayment.id), status: targetPayment.status },
    hasOtherOpenPayment: payRows.some((p) => Number(p.id) !== targetPaymentId && p.status === 'open'),
    items,
    now,
  };
}

function buildLateRefundInput(
  ctx: LockContext,
  event: Extract<PaymentEvent, { type: 'succeeded' }>,
  note: string,
  lateMailReason: string,
  nextOrderStatus: 'refunded' | 'cancelled' = 'refunded',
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
    nextOrderStatus,
    releaseHeldClaims: true,
    sendLateMail: lateMailReason !== 'account_deleted',
    lateMailReason,
  };
}

async function resolveRefundIfIneligible(
  tdb: Db,
  ctx: LockContext,
  event: Extract<PaymentEvent, { type: 'succeeded' }>,
  limits: { holdMinutes: number; ticketsPerDay: number; salesCloseMinutes: number; holdExtensions: number },
  hooks?: SettleHooks,
): Promise<'REFUNDED' | 'PAID' | 'PAID_LATE'> {
  const { order, targetPayment, items, now } = ctx;
  const hardReason =
    order.status === 'cancelled' ? 'order_cancelled'
    : !ctx.userExists || !order.userId ? 'account_deleted'
    : null;
  if (hardReason) {
    const status = order.status === 'cancelled' ? 'cancelled' : 'refunded';
    return recordRefundOutcome(tdb, buildLateRefundInput(ctx, event, `Payment could not be fulfilled: ${hardReason}.`, hardReason, status), hooks);
  }
  const onTimeHeld =
    order.status === 'pending' && order.expiresAt.getTime() > now.getTime() &&
    Number((await queryRows<{ c: number }>(
      tdb,
      sql`SELECT count(*)::int AS c FROM seat_claims WHERE order_id = ${order.id} AND state = 'held'`,
    ))[0]!.c) === items.length;
  if (onTimeHeld) {
    if (evaluateHeldOrderRaceDay(ctx.day, now) !== 'OPEN') {
      return recordRefundOutcome(tdb, buildLateRefundInput(ctx, event, 'Payment could not be fulfilled: sales_closed.', 'sales_closed'), hooks);
    }
    return finalizePaidOrder(tdb, {
      orderId: order.id, raceDayId: order.raceDayId, userId: order.userId!,
      paymentId: targetPayment.id, items, late: false, now, hooks,
    });
  }
  const lateReason = evaluateRaceDayOpen(ctx.day, now, limits) !== 'OPEN'
    ? 'sales_closed'
    : await checkLateReclaimEligibility(tdb, {
        orderId: order.id, raceDayId: order.raceDayId, userId: order.userId!,
        seatIds: items.map((i) => i.seatId), now, ticketsPerDay: limits.ticketsPerDay,
      });
  if (lateReason) {
    return recordRefundOutcome(tdb, buildLateRefundInput(ctx, event, `Late payment could not reclaim seats: ${lateReason}.`, lateReason), hooks);
  }
  return finalizePaidOrder(tdb, {
    orderId: order.id, raceDayId: order.raceDayId, userId: order.userId!,
    paymentId: targetPayment.id, items, late: true, now, hooks,
  });
}

async function handleSucceededEvent(
  tdb: Db,
  ctx: LockContext,
  event: Extract<PaymentEvent, { type: 'succeeded' }>,
  hooks?: SettleHooks,
): Promise<SettleOutcome> {
  const { order, targetPayment } = ctx;
  await tdb
    .update(payments)
    .set({
      status: 'succeeded',
      chargeRef: event.chargeRef,
      paidAt: event.paidAt,
      cardBrand: event.cardBrand ?? null,
      cardLast4: event.cardLast4 ?? null,
      amountMinor: event.amountMinor,
      currency: event.currency,
    })
    .where(eq(payments.id, targetPayment.id));
  await hooks?.onStep?.('after_payment_update');

  if (event.amountMinor !== order.totalMinor || event.currency !== order.currency) {
    console.error(
      `Payment amount/currency mismatch for order ${order.code}: got ${event.amountMinor} ${event.currency}, expected ${order.totalMinor} ${order.currency}`,
    );
    const shouldCloseOrder = !ctx.hasOtherOpenPayment && (order.status === 'pending' || order.status === 'expired');
    return recordRefundOutcome(tdb, {
      orderId: order.id, userId: order.userId, paymentId: targetPayment.id,
      amountMinor: event.amountMinor, currency: event.currency,
      reason: 'amount_mismatch', refundKey: `mismatch:${targetPayment.id}`,
      note: 'Collected amount or currency did not match order total.',
      nextOrderStatus: shouldCloseOrder ? 'refunded' : undefined,
      releaseHeldClaims: shouldCloseOrder,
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
  const limits = await getLimits(tdb);
  return resolveRefundIfIneligible(tdb, ctx, event, limits, hooks);
}

async function runSettleTx(tdb: Db, event: PaymentEvent, hooks?: SettleHooks): Promise<SettleOutcome> {
  const inserted = await tdb
    .insert(paymentEvents)
    .values({ gateway: event.gateway, eventId: event.eventId, type: event.type })
    .onConflictDoNothing()
    .returning({ eventId: paymentEvents.eventId });
  if (inserted.length === 0) return 'DUPLICATE';
  await hooks?.onStep?.('after_event_insert');

  const ref = (
    await queryRows<{ id: number; order_id: number; race_day_id: number; user_id: string | null }>(
      tdb,
      sql`
        SELECT p.id, p.order_id, o.race_day_id, o.user_id
        FROM payments p
        JOIN orders o ON o.id = p.order_id
        WHERE p.gateway = ${event.gateway}::payment_gateway AND p.gateway_ref = ${event.gatewayRef}
      `,
    )
  )[0];
  if (!ref) {
    // Do not permanently swallow an eventId if payment row was not committed yet.
    await tdb.execute(
      sql`DELETE FROM payment_events WHERE gateway = ${event.gateway}::payment_gateway AND event_id = ${event.eventId}`,
    );
    return 'UNKNOWN_PAYMENT';
  }

  const ctx = await acquireSettleLocks(tdb, Number(ref.id), Number(ref.order_id), Number(ref.race_day_id), ref.user_id);
  if (!ctx) {
    await tdb.execute(
      sql`DELETE FROM payment_events WHERE gateway = ${event.gateway}::payment_gateway AND event_id = ${event.eventId}`,
    );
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
  db: Db,
  event: PaymentEvent,
  hooks?: SettleHooks,
): Promise<SettleOutcome> {
  return db.transaction((tx) => runSettleTx(tx as unknown as Db, event, hooks));
}
