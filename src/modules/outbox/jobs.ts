import { and, eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { orders, payments, seatClaims } from '@/db/schema';
import { enqueue } from './enqueue';
import { cleanupImportPreviews } from './import-preview-cleanup';
import { cleanupRateLimits } from './rate-limit-cleanup';
import { runOutbox } from './run';
import type { OutboxHandlers, RunJobsResult } from './types';

async function lockAndExpireOrderTx(tdb: Db, orderId: number): Promise<boolean> {
  const refRows = await queryRows<{ race_day_id: number; user_id: string | null }>(
    tdb,
    sql`SELECT race_day_id, user_id FROM orders WHERE id = ${orderId}`,
  );
  const ref = refRows[0];
  if (!ref) return false;

  // Canonical lock order: race_days -> users -> orders -> payments -> seats -> seat_claims
  await tdb.execute(sql`SELECT id FROM race_days WHERE id = ${ref.race_day_id} FOR SHARE`);
  if (ref.user_id) {
    await tdb.execute(sql`SELECT id FROM users WHERE id = ${ref.user_id} FOR UPDATE`);
  }
  const order = (
    await queryRows<{ id: number; status: string; expires_at: Date | string }>(
      tdb,
      sql`SELECT id, status, expires_at FROM orders WHERE id = ${orderId} FOR UPDATE`,
    )
  )[0];
  if (!order || order.status !== 'pending') return false;

  const openPayments = await queryRows<{ id: number; gateway: 'stripe' | 'simulator'; gateway_ref: string }>(
    tdb,
    sql`SELECT id, gateway, gateway_ref FROM payments WHERE order_id = ${orderId} AND status = 'open' ORDER BY id FOR UPDATE`,
  );
  const seatRows = await queryRows<{ seat_id: number }>(
    tdb,
    sql`SELECT seat_id FROM order_items WHERE order_id = ${orderId} ORDER BY seat_id`,
  );
  if (seatRows.length > 0) {
    const idList = sql.join(seatRows.map((r) => sql`${Number(r.seat_id)}::int`), sql`, `);
    await tdb.execute(sql`SELECT id FROM seats WHERE id IN (${idList}) ORDER BY id FOR NO KEY UPDATE`);
  }
  const now = new Date((await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  if (new Date(order.expires_at).getTime() > now.getTime()) return false;

  for (const payment of openPayments) {
    const paymentId = Number(payment.id);
    await tdb.update(payments).set({ status: 'expired' }).where(eq(payments.id, paymentId));
    await enqueue(tdb, {
      kind: 'expire_payment',
      payload: { paymentId, gateway: payment.gateway, gatewayRef: payment.gateway_ref },
      dedupeKey: `expire_payment:${paymentId}`,
    });
  }
  await tdb.delete(seatClaims).where(and(eq(seatClaims.orderId, orderId), eq(seatClaims.state, 'held')));
  await tdb.update(orders).set({ status: 'expired' }).where(eq(orders.id, orderId));
  return true;
}

async function expireOnePendingOrder(db: Db, orderId: number): Promise<boolean> {
  return db.transaction((tx) => lockAndExpireOrderTx(tx as unknown as Db, orderId));
}

export async function expirePendingOrders(db: Db, limit = 100): Promise<number> {
  const candidates = await queryRows<{ id: number }>(
    db,
    sql`
      SELECT id FROM orders
      WHERE status = 'pending' AND expires_at <= clock_timestamp()
      ORDER BY id LIMIT ${limit}
    `,
  );
  let expiredCount = 0;
  for (const row of candidates) {
    try {
      if (await expireOnePendingOrder(db, Number(row.id))) expiredCount++;
    } catch (err) {
      console.error(`expirePendingOrders failed orderId=${row.id}:`, err instanceof Error ? err.name : 'UnknownError');
    }
  }
  return expiredCount;
}

export async function findCancelledRaceDaysNeedingRefund(db: Db): Promise<number[]> {
  const rows = await queryRows<{ id: number }>(
    db,
    sql`
      SELECT rd.id
      FROM race_days rd
      WHERE rd.status = 'cancelled'
        AND (
          EXISTS (SELECT 1 FROM tickets t WHERE t.race_day_id = rd.id AND t.status IN ('valid', 'used'))
          OR EXISTS (SELECT 1 FROM orders o WHERE o.race_day_id = rd.id AND o.status = 'pending')
          OR EXISTS (
            SELECT 1 FROM order_add_ons oa JOIN orders o ON o.id = oa.order_id
            WHERE o.race_day_id = rd.id AND o.status IN ('paid', 'partially_refunded') AND oa.cancelled_at IS NULL
          )
        )
      ORDER BY rd.id
    `,
  );
  return rows.map((r) => Number(r.id));
}

export interface RunJobsDeps {
  handlers: OutboxHandlers;
  cancelRaceDay?: (raceDayId: number) => Promise<void>;
  limit?: number;
  secretsToRedact?: readonly string[];
}

export async function runJobs(db: Db, deps: RunJobsDeps): Promise<RunJobsResult> {
  const expiredOrders = await expirePendingOrders(db);
  const cleanedImportPreviews = await cleanupImportPreviews(db);
  const cleanedRateLimits = await cleanupRateLimits(db);
  let cancelledRaceDays = 0;
  if (deps.cancelRaceDay) {
    const raceDayIds = await findCancelledRaceDaysNeedingRefund(db);
    for (const raceDayId of raceDayIds) {
      try {
        await deps.cancelRaceDay(raceDayId);
        cancelledRaceDays++;
      } catch (err) {
        console.error(`reconcileCancelledRaceDays failed raceDayId=${raceDayId}:`, err instanceof Error ? err.name : 'UnknownError');
      }
    }
  }
  const outboxResult = await runOutbox(db, deps.handlers, {
    limit: deps.limit ?? 50,
    secretsToRedact: deps.secretsToRedact,
  });
  return { expiredOrders, cancelledRaceDays, cleanedImportPreviews, cleanedRateLimits, outbox: outboxResult };
}
