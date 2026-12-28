import { and, desc, eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { orders, payments, refunds, seatClaims } from '@/db/schema';
import { enqueue } from '@/modules/outbox';
import {
  applyRefundWebhookEvent,
  dispatchRefundToGateway,
  formatRefundIdempotencyKey,
  refundRemainingOrderTx,
} from './refunds-ops';

export { applyRefundWebhookEvent, dispatchRefundToGateway };

export type RefundOrderResult =
  | { ok: true; value: { refundMinor: number; refundId: number | null; alreadyRefunded: boolean } }
  | { ok: false; error: 'NOT_FOUND' | 'NOTE_REQUIRED' | 'NOT_REFUNDABLE' };

export type CancelRaceDayResult =
  | { ok: true; value: { expiredOrders: number; refundedOrders: number; refundedMinor: number } }
  | { ok: false; error: 'NOT_FOUND' };

export interface CancelRaceDayHooks {
  onBeforeOrder?: (orderId: number, phase: 'pending' | 'paid', index: number) => void | Promise<void>;
}

export async function refundOrder(
  db: Db,
  input: { orderId: number; actorId: string; note: string },
): Promise<RefundOrderResult> {
  const note = input.note.trim();
  if (note.length === 0) return { ok: false, error: 'NOTE_REQUIRED' };

  const exists = await db.select({ id: orders.id, status: orders.status }).from(orders).where(eq(orders.id, input.orderId));
  if (exists.length === 0) return { ok: false, error: 'NOT_FOUND' };

  const res = await db.transaction((tx) =>
    refundRemainingOrderTx(tx as unknown as Db, {
      orderId: input.orderId,
      reason: 'admin',
      refundKey: `admin_order:${input.orderId}`,
      note: `[by ${input.actorId}] ${note}`,
    }),
  );
  if (res.skipped && !res.refundId) return { ok: false, error: 'NOT_REFUNDABLE' };
  return { ok: true, value: { refundMinor: res.refundMinor, refundId: res.refundId, alreadyRefunded: res.skipped } };
}

async function releasePendingOrderOnCancelTx(tdb: Db, raceDayId: number, orderId: number): Promise<boolean> {
  const ref = (await queryRows<{ user_id: string | null }>(tdb, sql`SELECT user_id FROM orders WHERE id = ${orderId}`))[0];
  if (!ref) return false;
  await tdb.execute(sql`SELECT id FROM race_days WHERE id = ${raceDayId} FOR SHARE`);
  if (ref.user_id) await tdb.execute(sql`SELECT id FROM users WHERE id = ${ref.user_id} FOR UPDATE`);
  const order = (await queryRows<{ status: string; expires_at: Date | string }>(
    tdb,
    sql`SELECT status, expires_at FROM orders WHERE id = ${orderId} FOR UPDATE`,
  ))[0];
  if (!order || order.status !== 'pending') return false;

  const openPayments = await queryRows<{ id: number; gateway: 'stripe' | 'simulator'; gateway_ref: string }>(
    tdb,
    sql`SELECT id, gateway, gateway_ref FROM payments WHERE order_id = ${orderId} AND status = 'open' ORDER BY id FOR UPDATE`,
  );
  const seatRows = await queryRows<{ seat_id: number }>(tdb, sql`SELECT seat_id FROM order_items WHERE order_id = ${orderId} ORDER BY seat_id`);
  if (seatRows.length > 0) {
    const sList = sql.join(seatRows.map((s) => sql`${Number(s.seat_id)}::int`), sql`, `);
    await tdb.execute(sql`SELECT id FROM seats WHERE id IN (${sList}) ORDER BY id FOR NO KEY UPDATE`);
  }
  const now = new Date((await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  for (const p of openPayments) {
    const paymentId = Number(p.id);
    await tdb.update(payments).set({ status: 'expired' }).where(eq(payments.id, paymentId));
    await enqueue(tdb, { kind: 'expire_payment', payload: { paymentId, gateway: p.gateway, gatewayRef: p.gateway_ref }, dedupeKey: `expire_payment:${paymentId}` });
  }
  await tdb.delete(seatClaims).where(and(eq(seatClaims.orderId, orderId), eq(seatClaims.state, 'held')));
  const nextStatus = new Date(order.expires_at).getTime() <= now.getTime() ? 'expired' : 'cancelled';
  await tdb.update(orders).set({ status: nextStatus }).where(eq(orders.id, orderId));
  return true;
}

async function markRaceDayCancelled(db: Db, raceDayId: number): Promise<boolean> {
  return db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    const locked = (await queryRows<{ status: string }>(
      tdb,
      sql`SELECT status FROM race_days WHERE id = ${raceDayId} FOR UPDATE`,
    ))[0];
    if (!locked || locked.status === 'finished') return false;
    if (locked.status !== 'cancelled') {
      await tdb.execute(sql`UPDATE race_days SET status = 'cancelled' WHERE id = ${raceDayId}`);
    }
    return true;
  });
}

export async function cancelRaceDay(
  db: Db,
  input: { raceDayId: number; actorId: string; note: string },
  hooks?: CancelRaceDayHooks,
): Promise<CancelRaceDayResult> {
  if (!(await markRaceDayCancelled(db, input.raceDayId))) return { ok: false, error: 'NOT_FOUND' };

  const pendingOrders = await queryRows<{ id: number }>(
    db,
    sql`SELECT id FROM orders WHERE race_day_id = ${input.raceDayId} AND status = 'pending' ORDER BY id`,
  );
  let expiredOrders = 0;
  for (let i = 0; i < pendingOrders.length; i++) {
    const orderId = Number(pendingOrders[i]!.id);
    await hooks?.onBeforeOrder?.(orderId, 'pending', i);
    try {
      if (await db.transaction((tx) => releasePendingOrderOnCancelTx(tx as unknown as Db, input.raceDayId, orderId))) {
        expiredOrders++;
      }
    } catch (err) {
      console.error(`cancelRaceDay pending order failed day=${input.raceDayId} order=${orderId}:`, err instanceof Error ? err.name : 'UnknownError');
    }
  }

  const paidOrders = await queryRows<{ id: number }>(
    db,
    sql`
      SELECT o.id FROM orders o
      WHERE o.race_day_id = ${input.raceDayId}
        AND o.status IN ('paid', 'partially_refunded')
        AND (
          EXISTS (SELECT 1 FROM tickets t WHERE t.order_id = o.id AND t.status IN ('valid', 'used'))
          OR EXISTS (SELECT 1 FROM order_add_ons oa WHERE oa.order_id = o.id AND oa.cancelled_at IS NULL)
        )
      ORDER BY o.id
    `,
  );
  let refundedOrders = 0;
  let refundedMinor = 0;
  const note = `[by ${input.actorId}] ${input.note.trim() || 'Race day cancelled'}`;
  for (let i = 0; i < paidOrders.length; i++) {
    const orderId = Number(paidOrders[i]!.id);
    await hooks?.onBeforeOrder?.(orderId, 'paid', i);
    try {
      const res = await db.transaction((tx) =>
        refundRemainingOrderTx(tx as unknown as Db, {
          orderId,
          reason: 'race_day_cancelled',
          refundKey: `race_day_cancel:${input.raceDayId}:${orderId}`,
          note,
        }),
      );
      if (!res.skipped) {
        refundedOrders++;
        refundedMinor += res.refundMinor;
      }
    } catch (err) {
      console.error(`cancelRaceDay paid order failed day=${input.raceDayId} order=${orderId}:`, err instanceof Error ? err.name : 'UnknownError');
    }
  }

  return { ok: true, value: { expiredOrders, refundedOrders, refundedMinor } };
}

export interface FailedRefundView {
  id: number;
  orderId: number;
  orderCode: string;
  paymentId: number;
  amountMinor: number;
  currency: 'USD' | 'JPY';
  reason: 'customer' | 'admin' | 'race_day_cancelled' | 'late_payment' | 'amount_mismatch';
  note: string | null;
  key: string;
  attempt: number;
  gatewayRef: string | null;
  createdAt: Date;
}

export async function listFailedRefunds(db: Db): Promise<FailedRefundView[]> {
  return db
    .select({
      id: refunds.id,
      orderId: refunds.orderId,
      orderCode: orders.code,
      paymentId: refunds.paymentId,
      amountMinor: refunds.amountMinor,
      currency: payments.currency,
      reason: refunds.reason,
      note: refunds.note,
      key: refunds.key,
      attempt: refunds.attempt,
      gatewayRef: refunds.gatewayRef,
      createdAt: refunds.createdAt,
    })
    .from(refunds)
    .innerJoin(orders, eq(refunds.orderId, orders.id))
    .innerJoin(payments, eq(refunds.paymentId, payments.id))
    .where(eq(refunds.status, 'failed'))
    .orderBy(desc(refunds.createdAt), desc(refunds.id));
}

const MAX_PG_INT4 = 2_147_483_647;

export async function retryFailedRefund(
  db: Db,
  refundId: number,
): Promise<{ ok: true; value: { attempt: number; idempotencyKey: string } } | { ok: false; error: 'NOT_FOUND' | 'NOT_FAILED' }> {
  if (!Number.isInteger(refundId) || refundId <= 0 || refundId > MAX_PG_INT4) {
    return { ok: false, error: 'NOT_FOUND' };
  }
  return db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    // Canonical lock order between outbox and refunds: outbox -> refunds
    await tdb.execute(sql`
      SELECT id FROM outbox
      WHERE kind = 'send_refund' AND done_at IS NULL AND payload->>'refundId' = ${String(refundId)}
      ORDER BY id FOR UPDATE
    `);
    const row = (await queryRows<{
      id: number; status: string; attempt: number; key: string;
      key_version: number; failure_confirmed: boolean;
    }>(
      tdb,
      sql`SELECT id, status, attempt, key, key_version, failure_confirmed FROM refunds WHERE id = ${refundId} FOR UPDATE`,
    ))[0];
    if (!row) return { ok: false as const, error: 'NOT_FOUND' as const };
    if (row.status !== 'failed') return { ok: false as const, error: 'NOT_FAILED' as const };

    const nextAttempt = Number(row.attempt) + 1;
    const confirmed = Boolean(row.failure_confirmed);
    const nextKeyVersion = confirmed ? Number(row.key_version) + 1 : Number(row.key_version);
    await tdb.execute(sql`
      UPDATE refunds
      SET status = 'queued',
          attempt = ${nextAttempt},
          key_version = ${nextKeyVersion},
          dispatch_count = ${confirmed ? sql`0` : sql`dispatch_count`},
          failure_confirmed = false,
          previous_gateway_refs = CASE
            WHEN gateway_ref IS NULL THEN previous_gateway_refs
            WHEN gateway_ref = ANY(previous_gateway_refs) THEN previous_gateway_refs
            ELSE array_append(previous_gateway_refs, gateway_ref)
          END,
          gateway_ref = NULL
      WHERE id = ${refundId}
    `);
    await tdb.execute(sql`
      UPDATE outbox SET done_at = clock_timestamp(), locked_until = NULL
      WHERE kind = 'send_refund' AND done_at IS NULL AND payload->>'refundId' = ${String(refundId)}
    `);
    await enqueue(tdb, {
      kind: 'send_refund',
      payload: { refundId, attempt: nextAttempt },
      dedupeKey: `send_refund:${refundId}:${nextAttempt}`,
    });
    return {
      ok: true as const,
      value: { attempt: nextAttempt, idempotencyKey: formatRefundIdempotencyKey(row.key, nextKeyVersion) },
    };
  });
}
