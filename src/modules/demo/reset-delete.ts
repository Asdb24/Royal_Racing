import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';

const BATCH_SIZE = 50;

export interface CandidateOrderRow {
  id: number;
  race_day_id: number;
  user_id: string | null;
}

export async function countActiveCheckoutDemoOrders(db: Db): Promise<number> {
  const [row] = await queryRows<{ c: number }>(
    db,
    sql`
      SELECT count(*)::int AS c
      FROM orders
      WHERE is_demo = true
        AND status = 'pending'
        AND expires_at > clock_timestamp()
    `,
  );
  return Number(row?.c ?? 0);
}

async function lockOrderBatchTargets(
  tdb: Db,
  candidates: readonly CandidateOrderRow[],
): Promise<number[]> {
  const dayIds = [...new Set(candidates.map((r) => Number(r.race_day_id)))].sort((a, b) => a - b);
  const userIds = [...new Set(candidates.map((r) => r.user_id).filter((id): id is string => typeof id === 'string'))].sort();
  const candidateIds = candidates.map((r) => Number(r.id)).sort((a, b) => a - b);

  // Canonical lock order: race_days -> users -> orders
  if (dayIds.length > 0) {
    await tdb.execute(sql`
      SELECT id FROM race_days WHERE id = ANY(${sql.param(dayIds)}::int[]) ORDER BY id ASC FOR SHARE
    `);
  }
  if (userIds.length > 0) {
    await tdb.execute(sql`
      SELECT id FROM users WHERE id = ANY(${sql.param(userIds)}::text[]) ORDER BY id ASC FOR UPDATE
    `);
  }
  const locked = await queryRows<{
    id: number;
    is_demo: boolean;
    status: string;
    is_unexpired: boolean;
  }>(
    tdb,
    sql`
      SELECT id, is_demo, status, (expires_at > clock_timestamp()) AS is_unexpired
      FROM orders
      WHERE id = ANY(${sql.param(candidateIds)}::int[])
      ORDER BY id ASC
      FOR UPDATE
    `,
  );
  return locked
    .filter((r) => r.is_demo === true && !(r.status === 'pending' && r.is_unexpired))
    .map((r) => Number(r.id));
}

async function lockOutboxForOrders(
  tdb: Db,
  orderIds: readonly number[],
  paymentIds: readonly number[],
  refundIds: readonly number[],
): Promise<number[]> {
  const predicates = [sql`payload->>'orderId' = ANY(${sql.param(orderIds.map(String))}::text[])`];
  if (paymentIds.length > 0) {
    predicates.push(sql`payload->>'paymentId' = ANY(${sql.param(paymentIds.map(String))}::text[])`);
  }
  if (refundIds.length > 0) {
    predicates.push(sql`payload->>'refundId' = ANY(${sql.param(refundIds.map(String))}::text[])`);
  }
  const rows = await queryRows<{ id: number }>(
    tdb,
    sql`SELECT id FROM outbox WHERE ${sql.join(predicates, sql` OR `)} ORDER BY id ASC FOR UPDATE`,
  );
  return rows.map((r) => Number(r.id));
}

async function lockOrderChildren(tdb: Db, orderIds: readonly number[]) {
  const ordArr = sql`${sql.param([...orderIds])}::int[]`;
  const payRows = await queryRows<{ id: number }>(
    tdb,
    sql`SELECT id FROM payments WHERE order_id = ANY(${ordArr}) ORDER BY id ASC FOR UPDATE`,
  );
  const paymentIds = payRows.map((r) => Number(r.id));

  await tdb.execute(sql`
    SELECT id FROM race_day_add_ons
    WHERE id IN (SELECT DISTINCT race_day_add_on_id FROM order_add_ons WHERE order_id = ANY(${ordArr}))
    ORDER BY id ASC FOR SHARE
  `);
  await tdb.execute(sql`
    SELECT id FROM seats
    WHERE id IN (
      SELECT seat_id FROM order_items WHERE order_id = ANY(${ordArr})
      UNION
      SELECT seat_id FROM seat_claims WHERE order_id = ANY(${ordArr})
    )
    ORDER BY id ASC FOR NO KEY UPDATE
  `);
  await tdb.execute(sql`
    SELECT race_day_id, seat_id FROM seat_claims
    WHERE order_id = ANY(${ordArr})
    ORDER BY race_day_id ASC, seat_id ASC FOR UPDATE
  `);
  const ticketRows = await queryRows<{ id: number }>(
    tdb,
    sql`SELECT id FROM tickets WHERE order_id = ANY(${ordArr}) ORDER BY id ASC FOR UPDATE`,
  );
  const ticketIds = ticketRows.map((r) => Number(r.id));

  // Lock outbox BEFORE refunds to match markDeadRefundFailed lock order.
  const refIdRows = await queryRows<{ id: number }>(
    tdb,
    sql`SELECT id FROM refunds WHERE order_id = ANY(${ordArr}) ORDER BY id ASC`,
  );
  const outboxIds = await lockOutboxForOrders(tdb, orderIds, paymentIds, refIdRows.map((r) => Number(r.id)));
  await tdb.execute(sql`SELECT id FROM refunds WHERE order_id = ANY(${ordArr}) ORDER BY id ASC FOR UPDATE`);
  return { ticketIds, outboxIds };
}

async function deleteLockedOrderBatch(
  tdb: Db,
  orderIds: readonly number[],
  ticketIds: readonly number[],
  outboxIds: readonly number[],
): Promise<void> {
  const ordArr = sql`${sql.param([...orderIds])}::int[]`;
  if (outboxIds.length > 0) {
    await tdb.execute(sql`DELETE FROM outbox WHERE id = ANY(${sql.param([...outboxIds])}::int[])`);
  }
  if (ticketIds.length > 0) {
    await tdb.execute(sql`DELETE FROM check_ins WHERE ticket_id = ANY(${sql.param([...ticketIds])}::int[])`);
  }
  await tdb.execute(sql`SELECT set_config('royal.demo_reset', 'on', true)`);
  await tdb.execute(sql`DELETE FROM invoices WHERE order_id = ANY(${ordArr}) AND kind = 'adjustment'`);
  await tdb.execute(sql`DELETE FROM invoices WHERE order_id = ANY(${ordArr})`);
  await tdb.execute(sql`DELETE FROM tickets WHERE order_id = ANY(${ordArr})`);
  await tdb.execute(sql`DELETE FROM seat_claims WHERE order_id = ANY(${ordArr})`);
  await tdb.execute(sql`DELETE FROM refunds WHERE order_id = ANY(${ordArr})`);
  await tdb.execute(sql`DELETE FROM payments WHERE order_id = ANY(${ordArr})`);
  await tdb.execute(sql`DELETE FROM order_add_ons WHERE order_id = ANY(${ordArr})`);
  await tdb.execute(sql`DELETE FROM order_items WHERE order_id = ANY(${ordArr})`);
  await tdb.execute(sql`DELETE FROM orders WHERE id = ANY(${ordArr})`);
}

export async function deleteNonActiveDemoOrdersBatched(
  db: Db,
  onBatch?: () => Promise<boolean>,
): Promise<{ deletedOrders: number; leaseLost: boolean }> {
  let afterId = 0;
  let deletedOrders = 0;

  while (true) {
    if (onBatch && !(await onBatch())) {
      return { deletedOrders, leaseLost: true };
    }
    const candidates = await queryRows<CandidateOrderRow>(
      db,
      sql`
        SELECT id, race_day_id, user_id
        FROM orders
        WHERE is_demo = true
          AND id > ${afterId}
          AND NOT (status = 'pending' AND expires_at > clock_timestamp())
        ORDER BY id ASC
        LIMIT ${BATCH_SIZE}
      `,
    );
    if (candidates.length === 0) break;
    afterId = Number(candidates[candidates.length - 1]!.id);

    const batchDeleted = await db.transaction(async (tx) => {
      const tdb = tx as unknown as Db;
      const orderIds = await lockOrderBatchTargets(tdb, candidates);
      if (orderIds.length === 0) return 0;
      const { ticketIds, outboxIds } = await lockOrderChildren(tdb, orderIds);
      await deleteLockedOrderBatch(tdb, orderIds, ticketIds, outboxIds);
      return orderIds.length;
    });
    deletedOrders += batchDeleted;
  }

  return { deletedOrders, leaseLost: false };
}
