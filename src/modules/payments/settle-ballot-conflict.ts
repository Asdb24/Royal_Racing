import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { paymentEvents, payments } from '@/db/schema';
import {
  deleteHeldClaimsAndEnqueueWaitlist,
  evaluateRaceDayOpen,
  getLimits,
  lockLotteryForShare,
  lockRaceDayForShare,
} from '@/modules/booking';
import type { PaymentEvent, SettleHooks } from './events';
import { recordRefundOutcome } from './settle-late';

export function findPgError(err: unknown): { code?: string; constraint?: string } | null {
  let cur: unknown = err;
  while (cur && typeof cur === 'object') {
    const candidate = cur as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (typeof candidate.code === 'string') {
      return {
        code: candidate.code,
        constraint: typeof candidate.constraint === 'string' ? candidate.constraint : undefined,
      };
    }
    cur = candidate.cause;
  }
  return null;
}

export function isBallotPaidUniqueConflict(err: unknown): boolean {
  const pgErr = findPgError(err);
  return pgErr?.code === '23505' && pgErr.constraint === 'orders_lottery_entry_paid_unique';
}

export function resolveUnpaidAutoRefundOrderStatus(order: {
  status: 'pending' | 'paid' | 'expired' | 'cancelled' | 'partially_refunded' | 'refunded';
  lotteryEntryId: number | null;
}): 'cancelled' | 'refunded' {
  return order.status === 'cancelled' || order.lotteryEntryId !== null ? 'cancelled' : 'refunded';
}

async function lockConflictContext(
  tdb: Db,
  targetPaymentId: number,
  orderId: number,
  raceDayId: number,
  userId: string | null,
) {
  // Canonical lock order: race_days -> lotteries -> users -> orders -> payments -> seats -> seat_claims -> lottery_entries
  const day = await lockRaceDayForShare(tdb, raceDayId);
  await lockLotteryForShare(tdb, raceDayId);
  if (userId) {
    await tdb.execute(sql`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`);
  }
  const order = (
    await queryRows<{
      id: number;
      user_id: string | null;
      status: 'pending' | 'paid' | 'expired' | 'cancelled' | 'partially_refunded' | 'refunded';
      lottery_entry_id: number | null;
      is_demo: boolean;
    }>(tdb, sql`SELECT id, user_id, status, lottery_entry_id, is_demo FROM orders WHERE id = ${orderId} FOR UPDATE`)
  )[0];
  if (!order) return null;

  const payRows = await queryRows<{ id: number; status: string }>(
    tdb,
    sql`SELECT id, status FROM payments WHERE order_id = ${orderId} ORDER BY id FOR UPDATE`,
  );
  const targetPayment = payRows.find((p) => Number(p.id) === targetPaymentId);
  if (!targetPayment) return null;

  const seatRows = await queryRows<{ seat_id: number }>(
    tdb,
    sql`SELECT seat_id FROM order_items WHERE order_id = ${orderId} ORDER BY seat_id`,
  );
  if (seatRows.length > 0) {
    const sList = sql.join(seatRows.map((s) => sql`${Number(s.seat_id)}::int`), sql`, `);
    await tdb.execute(sql`SELECT id, stand_id FROM seats WHERE id IN (${sList}) ORDER BY id FOR NO KEY UPDATE`);
  }
  await tdb.execute(
    sql`SELECT race_day_id, seat_id FROM seat_claims WHERE order_id = ${orderId} AND state = 'held' ORDER BY race_day_id, seat_id FOR UPDATE`,
  );
  if (order.lottery_entry_id !== null) {
    await tdb.execute(
      sql`SELECT id FROM lottery_entries WHERE id = ${Number(order.lottery_entry_id)} FOR UPDATE`,
    );
  }
  const [clock] = await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`);
  const isOnSale = evaluateRaceDayOpen(day, new Date(clock!.now), await getLimits(tdb)) === 'OPEN';
  return { order, targetPayment, openRaceDayIds: isOnSale ? [raceDayId] : [] };
}

async function applyConflictRefund(
  tdb: Db,
  ctx: NonNullable<Awaited<ReturnType<typeof lockConflictContext>>>,
  orderId: number,
  targetPaymentId: number,
  event: Extract<PaymentEvent, { type: 'succeeded' }>,
  hooks?: SettleHooks,
): Promise<'REFUNDED'> {
  await deleteHeldClaimsAndEnqueueWaitlist(tdb, orderId, {
    reason: 'late_refund',
    refId: targetPaymentId,
    isDemo: ctx.order.is_demo === true,
    onlyRaceDayIds: ctx.openRaceDayIds,
  });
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
    .where(eq(payments.id, targetPaymentId));

  const nextOrderStatus = ['paid', 'partially_refunded', 'refunded'].includes(ctx.order.status)
    ? undefined
    : resolveUnpaidAutoRefundOrderStatus({
        status: ctx.order.status,
        lotteryEntryId: ctx.order.lottery_entry_id === null ? null : Number(ctx.order.lottery_entry_id),
      });
  return recordRefundOutcome(
    tdb,
    {
      orderId,
      userId: ctx.order.user_id,
      paymentId: targetPaymentId,
      amountMinor: event.amountMinor,
      currency: event.currency,
      reason: 'late_payment',
      refundKey: `late:${targetPaymentId}`,
      note: 'Late payment could not reclaim seats: ballot_already_claimed.',
      nextOrderStatus,
      releaseHeldClaims: false,
      sendLateMail: true,
      lateMailReason: 'ballot_already_claimed',
    },
    hooks,
  );
}

export async function handleBallotUniqueConflictTx(
  tdb: Db,
  event: Extract<PaymentEvent, { type: 'succeeded' }>,
  hooks?: SettleHooks,
): Promise<'REFUNDED' | 'DUPLICATE' | 'UNKNOWN_PAYMENT'> {
  const inserted = await tdb
    .insert(paymentEvents)
    .values({ gateway: event.gateway, eventId: event.eventId, type: event.type })
    .onConflictDoNothing()
    .returning({ eventId: paymentEvents.eventId });
  if (inserted.length === 0) return 'DUPLICATE';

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
    await tdb.execute(
      sql`DELETE FROM payment_events WHERE gateway = ${event.gateway}::payment_gateway AND event_id = ${event.eventId}`,
    );
    return 'UNKNOWN_PAYMENT';
  }

  const targetPaymentId = Number(ref.id);
  const orderId = Number(ref.order_id);
  const ctx = await lockConflictContext(tdb, targetPaymentId, orderId, Number(ref.race_day_id), ref.user_id);
  if (!ctx) {
    await tdb.execute(
      sql`DELETE FROM payment_events WHERE gateway = ${event.gateway}::payment_gateway AND event_id = ${event.eventId}`,
    );
    return 'UNKNOWN_PAYMENT';
  }
  if (ctx.targetPayment.status === 'succeeded') return 'DUPLICATE';
  return applyConflictRefund(tdb, ctx, orderId, targetPaymentId, event, hooks);
}
