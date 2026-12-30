import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { INVOICE_COUNTER_LOCK_KEY } from '@/modules/invoicing';

const USER_BATCH_SIZE = 50;

/**
 * The delete trigger locks one buyer after another, so two buyers in one batch could be
 * locked in the opposite order of a sale. Lock everything it touches first, in the shared order.
 */
async function lockOrdersOfUsers(tdb: Db, userIds: readonly string[]): Promise<void> {
  const ids = sql`${sql.param([...userIds])}::text[]`;
  await tdb.execute(sql`SELECT id FROM orders WHERE user_id = ANY(${ids}) ORDER BY id ASC FOR UPDATE`);
  await tdb.execute(sql`
    SELECT p.id FROM payments p JOIN orders o ON o.id = p.order_id
    WHERE o.user_id = ANY(${ids}) AND o.status = 'pending' AND p.status = 'open'
    ORDER BY p.id ASC FOR UPDATE OF p
  `);
  await tdb.execute(sql`
    SELECT id FROM seats
    WHERE id IN (
      SELECT oi.seat_id FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE o.user_id = ANY(${ids}) AND o.status = 'pending'
    )
    ORDER BY id ASC FOR NO KEY UPDATE
  `);
}

export async function deleteExpiredDemoUsersBatched(
  db: Db,
  onBatch?: () => Promise<boolean>,
): Promise<{ deletedUsers: number; leaseLost: boolean }> {
  let afterId = '';
  let deletedUsers = 0;

  while (true) {
    if (onBatch && !(await onBatch())) {
      return { deletedUsers, leaseLost: true };
    }
    const candidates = await queryRows<{ id: string }>(
      db,
      sql`
        SELECT id FROM users
        WHERE is_demo = true
          AND demo_expires_at <= clock_timestamp()
          AND id > ${afterId}
        ORDER BY id ASC
        LIMIT ${USER_BATCH_SIZE}
      `,
    );
    if (candidates.length === 0) break;
    afterId = candidates[candidates.length - 1]!.id;
    const candidateIds = candidates.map((r) => r.id);

    const batchDeleted = await db.transaction(async (tx) => {
      const tdb = tx as unknown as Db;
      const idArr = sql`${sql.param(candidateIds)}::text[]`;
      await tdb.execute(sql`SELECT id FROM users WHERE id = ANY(${idArr}) ORDER BY id ASC FOR UPDATE`);
      // Re-check after holding users FOR UPDATE so concurrent holds are serialized.
      const eligible = await queryRows<{ id: string }>(
        tdb,
        sql`
          SELECT u.id FROM users u
          WHERE u.id = ANY(${idArr})
            AND u.is_demo = true
            AND u.demo_expires_at <= clock_timestamp()
            AND NOT EXISTS (
              SELECT 1 FROM orders o
              WHERE o.user_id = u.id
                AND o.status = 'pending'
                AND o.expires_at > clock_timestamp()
            )
          ORDER BY u.id ASC
        `,
      );
      if (eligible.length === 0) return 0;
      await lockOrdersOfUsers(tdb, eligible.map((r) => r.id));
      const deleted = await queryRows<{ id: string }>(
        tdb,
        sql`DELETE FROM users WHERE id = ANY(${sql.param(eligible.map((r) => r.id))}::text[]) RETURNING id`,
      );
      return deleted.length;
    });
    deletedUsers += batchDeleted;
  }

  return { deletedUsers, leaseLost: false };
}

export async function deleteStaleRealCustomersBatched(
  db: Db,
  onBatch?: () => Promise<boolean>,
): Promise<{ deletedUsers: number; leaseLost: boolean }> {
  let afterId = '';
  let deletedUsers = 0;

  while (true) {
    if (onBatch && !(await onBatch())) {
      return { deletedUsers, leaseLost: true };
    }
    const candidates = await queryRows<{ id: string }>(
      db,
      sql`
        SELECT id FROM users
        WHERE is_demo = false
          AND role = 'customer'
          AND created_at <= clock_timestamp() - interval '30 days'
          AND id > ${afterId}
        ORDER BY id ASC
        LIMIT ${USER_BATCH_SIZE}
      `,
    );
    if (candidates.length === 0) break;
    afterId = candidates[candidates.length - 1]!.id;
    const candidateIds = candidates.map((r) => r.id);

    const batchDeleted = await db.transaction(async (tx) => {
      const tdb = tx as unknown as Db;
      const idArr = sql`${sql.param(candidateIds)}::text[]`;
      await tdb.execute(sql`SELECT id FROM users WHERE id = ANY(${idArr}) ORDER BY id ASC FOR UPDATE`);
      const eligible = await queryRows<{ id: string }>(
        tdb,
        sql`
          SELECT id FROM users
          WHERE id = ANY(${idArr})
            AND is_demo = false
            AND role = 'customer'
            AND created_at <= clock_timestamp() - interval '30 days'
          ORDER BY id ASC
        `,
      );
      if (eligible.length === 0) return 0;
      await lockOrdersOfUsers(tdb, eligible.map((r) => r.id));
      // Trigger aa_release_user_holds_before_delete releases holds, expires payments, and enqueues expire_payment.
      const deleted = await queryRows<{ id: string }>(
        tdb,
        sql`DELETE FROM users WHERE id = ANY(${sql.param(eligible.map((r) => r.id))}::text[]) RETURNING id`,
      );
      return deleted.length;
    });
    deletedUsers += batchDeleted;
  }

  return { deletedUsers, leaseLost: false };
}

export async function resetInvoiceCounterIfEmpty(db: Db): Promise<boolean> {
  return db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    await tdb.execute(sql`SELECT pg_advisory_xact_lock(${INVOICE_COUNTER_LOCK_KEY})`);
    const [row] = await queryRows<{ c: number }>(
      tdb,
      sql`SELECT count(*)::int AS c FROM invoices`,
    );
    if (Number(row?.c ?? 0) !== 0) return false;
    await tdb.execute(sql`DELETE FROM invoice_counters`);
    return true;
  });
}
