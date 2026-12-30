import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { unlinkBallotOrders } from './reset-ballot';
import { ORDER_IN_PROTECTED_LOTTERY, ORDER_IN_PROTECTED_RESALE } from './reset-protected';
import { lockResaleForOrderBatch, withResaleLinkedOrders } from './reset-resale';
import { unlinkWaitlistOrders } from './reset-waitlist';

const BATCH_SIZE = 50;

export interface CandidateOrderRow {
  id: number;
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
  const userIds = [...new Set(candidates.map((r) => r.user_id).filter((id): id is string => typeof id === 'string'))].sort();
  const candidateIds = candidates.map((r) => Number(r.id)).sort((a, b) => a - b);

  // Canonical lock order: race_days -> lotteries -> users -> orders
  await tdb.execute(sql`
    SELECT id FROM race_days
    WHERE id IN (
      SELECT race_day_id FROM orders WHERE id = ANY(${sql.param(candidateIds)}::int[])
      UNION
      SELECT race_day_id FROM order_items WHERE order_id = ANY(${sql.param(candidateIds)}::int[])
    )
    ORDER BY id ASC FOR SHARE
  `);
  await tdb.execute(sql`
    SELECT id FROM lotteries
    WHERE id IN (
      SELECT e.lottery_id FROM lottery_entries e
      JOIN orders o ON o.lottery_entry_id = e.id OR e.order_id = o.id
      WHERE o.id = ANY(${sql.param(candidateIds)}::int[])
    )
    ORDER BY id ASC FOR UPDATE
  `);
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
    is_protected: boolean;
  }>(
    tdb,
    sql`
      SELECT o.id, o.is_demo, o.status, (o.expires_at > clock_timestamp()) AS is_unexpired,
        (${ORDER_IN_PROTECTED_LOTTERY} OR ${ORDER_IN_PROTECTED_RESALE}) AS is_protected
      FROM orders o
      WHERE o.id = ANY(${sql.param(candidateIds)}::int[])
      ORDER BY o.id ASC
      FOR UPDATE OF o
    `,
  );
  return locked
    .filter((r) => r.is_demo === true && !r.is_protected && !(r.status === 'pending' && r.is_unexpired))
    .map((r) => Number(r.id));
}

async function lockOutboxFor(
  tdb: Db,
  idsByKey: Record<string, readonly number[]>,
  resaleListingIds: readonly number[],
): Promise<number[]> {
  const predicates = Object.entries(idsByKey)
    .filter(([, ids]) => ids.length > 0)
    .map(([key, ids]) => sql`payload->>${key}::text = ANY(${sql.param(ids.map(String))}::text[])`);
  if (resaleListingIds.length > 0) {
    predicates.push(
      sql`(kind = 'resale_sold_mail' AND payload->>'listingId' = ANY(${sql.param(resaleListingIds.map(String))}::text[]))`,
    );
  }
  const rows = await queryRows<{ id: number }>(
    tdb,
    sql`SELECT id FROM outbox WHERE ${sql.join(predicates, sql` OR `)} ORDER BY id ASC FOR UPDATE`,
  );
  return rows.map((r) => Number(r.id));
}

async function lockOrderChildren(tdb: Db, orderIds: readonly number[]) {
  const ordArr = sql`${sql.param([...orderIds])}::int[]`;
  const payRows = await queryRows<{ id: number; order_id: number }>(
    tdb,
    sql`SELECT id, order_id FROM payments WHERE order_id = ANY(${ordArr}) ORDER BY id ASC FOR UPDATE`,
  );
  await tdb.execute(sql`
    SELECT id FROM race_day_add_ons
    WHERE id IN (SELECT DISTINCT race_day_add_on_id FROM order_add_ons WHERE order_id = ANY(${ordArr}))
    ORDER BY id ASC FOR SHARE
  `);
  await tdb.execute(sql`
    SELECT id FROM seats
    WHERE id IN (
      SELECT seat_id FROM order_items WHERE order_id = ANY(${ordArr})
      UNION SELECT seat_id FROM seat_claims WHERE order_id = ANY(${ordArr})
    ) ORDER BY id ASC FOR NO KEY UPDATE
  `);
  await tdb.execute(sql`SELECT race_day_id, seat_id FROM seat_claims WHERE order_id = ANY(${ordArr}) ORDER BY race_day_id ASC, seat_id ASC FOR UPDATE`);
  const ticketRows = await queryRows<{ id: number; order_id: number }>(
    tdb,
    sql`SELECT id, order_id FROM tickets WHERE order_id = ANY(${ordArr}) ORDER BY id ASC FOR UPDATE`,
  );
  const ticketIds = ticketRows.map((r) => Number(r.id));
  const transferRows = await queryRows<{ id: number; ticket_id: number }>(
    tdb,
    sql`SELECT id, ticket_id FROM ticket_transfers WHERE ticket_id = ANY(${sql.param(ticketIds)}::int[]) ORDER BY id ASC FOR UPDATE`,
  );
  const { safeOrderIds, doomedListingIds } = await lockResaleForOrderBatch(tdb, orderIds, ticketIds);
  const safeSet = new Set(safeOrderIds);
  const safePayIds = payRows.filter((r) => safeSet.has(Number(r.order_id))).map((r) => Number(r.id));
  const safeTicketIds = ticketRows.filter((r) => safeSet.has(Number(r.order_id))).map((r) => Number(r.id));
  const safeTicketSet = new Set(safeTicketIds);
  const safeTransferIds = transferRows.filter((r) => safeTicketSet.has(Number(r.ticket_id))).map((r) => Number(r.id));
  const safeArr = sql`${sql.param(safeOrderIds)}::int[]`;
  await tdb.execute(sql`SELECT id FROM waitlist_entries WHERE order_id = ANY(${safeArr}) ORDER BY id ASC FOR UPDATE`);
  await tdb.execute(sql`
    SELECT id FROM lottery_entries
    WHERE order_id = ANY(${safeArr}) OR id IN (SELECT lottery_entry_id FROM orders WHERE id = ANY(${safeArr}))
    ORDER BY id ASC FOR UPDATE
  `);
  // Lock outbox BEFORE refunds to match markDeadRefundFailed lock order.
  const refIdRows = await queryRows<{ id: number }>(tdb, sql`SELECT id FROM refunds WHERE order_id = ANY(${safeArr}) ORDER BY id ASC`);
  const outboxIds = safeOrderIds.length > 0
    ? await lockOutboxFor(tdb, {
        orderId: safeOrderIds, paymentId: safePayIds,
        refundId: refIdRows.map((r) => Number(r.id)), ticketId: safeTicketIds, transferId: safeTransferIds,
      }, doomedListingIds)
    : [];
  await tdb.execute(sql`SELECT id FROM refunds WHERE order_id = ANY(${safeArr}) ORDER BY id ASC FOR UPDATE`);
  return { safeOrderIds, safeTicketIds, doomedListingIds, outboxIds };
}

async function deleteLockedOrderBatch(
  tdb: Db,
  orderIds: readonly number[],
  ticketIds: readonly number[],
  doomedListingIds: readonly number[],
  outboxIds: readonly number[],
): Promise<void> {
  const ordArr = sql`${sql.param([...orderIds])}::int[]`;
  if (outboxIds.length > 0) {
    await tdb.execute(sql`DELETE FROM outbox WHERE id = ANY(${sql.param([...outboxIds])}::int[])`);
  }
  await tdb.execute(sql`UPDATE orders SET resale_listing_id = NULL WHERE id = ANY(${ordArr}) AND resale_listing_id IS NOT NULL`);
  if (doomedListingIds.length > 0) {
    await tdb.execute(sql`DELETE FROM resale_listings WHERE id = ANY(${sql.param([...doomedListingIds])}::int[])`);
  }
  if (ticketIds.length > 0) {
    await tdb.execute(sql`DELETE FROM check_ins WHERE ticket_id = ANY(${sql.param([...ticketIds])}::int[])`);
    await tdb.execute(sql`DELETE FROM ticket_transfers WHERE ticket_id = ANY(${sql.param([...ticketIds])}::int[])`);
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
  await unlinkBallotOrders(tdb, orderIds);
  await unlinkWaitlistOrders(tdb, orderIds);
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
        SELECT o.id, o.user_id
        FROM orders o
        WHERE o.is_demo = true
          AND o.id > ${afterId}
          AND NOT (o.status = 'pending' AND o.expires_at > clock_timestamp())
          AND NOT ${ORDER_IN_PROTECTED_LOTTERY}
          AND NOT ${ORDER_IN_PROTECTED_RESALE}
        ORDER BY o.id ASC
        LIMIT ${BATCH_SIZE}
      `,
    );
    if (candidates.length === 0) break;
    afterId = Number(candidates[candidates.length - 1]!.id);

    const batchDeleted = await db.transaction(async (tx) => {
      const tdb = tx as unknown as Db;
      const orderIds = await lockOrderBatchTargets(tdb, await withResaleLinkedOrders(tdb, candidates));
      if (orderIds.length === 0) return 0;
      const { safeOrderIds, safeTicketIds, doomedListingIds, outboxIds } = await lockOrderChildren(tdb, orderIds);
      if (safeOrderIds.length === 0) return 0;
      await deleteLockedOrderBatch(tdb, safeOrderIds, safeTicketIds, doomedListingIds, outboxIds);
      return safeOrderIds.length;
    });
    deletedOrders += batchDeleted;
  }

  return { deletedOrders, leaseLost: false };
}
