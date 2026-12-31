import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { INVOICE_COUNTER_LOCK_KEY } from '@/modules/invoicing';
import { PROTECTED_LOTTERIES, PROTECTED_RESALE_LISTINGS } from './reset-protected';
import { lockRowsOfUsers } from './reset-user-locks';

const USER_BATCH_SIZE = 50;

async function deleteExpiredDemoUserBatch(tdb: Db, candidateIds: readonly string[]): Promise<number> {
  const idArr = sql`${sql.param([...candidateIds])}::text[]`;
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
          SELECT 1 FROM orders o WHERE o.user_id = u.id AND o.status = 'pending' AND o.expires_at > clock_timestamp()
        )
        AND NOT EXISTS (
          SELECT 1 FROM lottery_entries e WHERE e.user_id = u.id AND e.lottery_id IN (${PROTECTED_LOTTERIES})
        )
        AND NOT EXISTS (
          SELECT 1 FROM resale_listings rl WHERE rl.seller_user_id = u.id AND rl.id IN (${PROTECTED_RESALE_LISTINGS})
        )
        AND NOT EXISTS (
          SELECT 1 FROM check_ins ci
          JOIN tickets t ON t.id = ci.ticket_id
          JOIN orders o ON o.id = t.order_id
          WHERE ci.staff_id = u.id AND o.is_demo = true
        )
      ORDER BY u.id ASC
    `,
  );
  if (eligible.length === 0) return 0;
  const eligibleIds = eligible.map((r) => r.id);
  await lockRowsOfUsers(tdb, eligibleIds);
  const eligibleArr = sql`${sql.param(eligibleIds)}::text[]`;
  await tdb.execute(sql`DELETE FROM check_ins WHERE staff_id = ANY(${eligibleArr}) AND ticket_id IS NULL`);
  const deleted = await queryRows<{ id: string }>(
    tdb,
    sql`DELETE FROM users WHERE id = ANY(${eligibleArr}) RETURNING id`,
  );
  return deleted.length;
}

export async function deleteDemoStaffCheckInsBatched(
  db: Db,
  onBatch?: () => Promise<boolean>,
): Promise<{ deletedCheckIns: number; leaseLost: boolean }> {
  let afterId = '';
  let deletedCheckIns = 0;

  while (true) {
    if (onBatch && !(await onBatch())) return { deletedCheckIns, leaseLost: true };
    const candidates = await queryRows<{ id: string }>(
      db,
      sql`
        SELECT u.id FROM users u
        WHERE u.is_demo = true AND u.id > ${afterId}
          AND EXISTS (SELECT 1 FROM check_ins ci WHERE ci.staff_id = u.id AND ci.ticket_id IS NULL)
        ORDER BY u.id ASC LIMIT ${USER_BATCH_SIZE}
      `,
    );
    if (candidates.length === 0) break;
    afterId = candidates[candidates.length - 1]!.id;
    const candidateIds = candidates.map((r) => r.id);
    const removed = await db.transaction(async (tx) => {
      const tdb = tx as unknown as Db;
      const idArr = sql`${sql.param(candidateIds)}::text[]`;
      const locked = await queryRows<{ id: string }>(
        tdb,
        sql`SELECT id FROM users WHERE id = ANY(${idArr}) AND is_demo = true ORDER BY id ASC FOR SHARE`,
      );
      if (locked.length === 0) return 0;
      const deleted = await queryRows<{ id: number }>(
        tdb,
        sql`
          DELETE FROM check_ins
          WHERE staff_id = ANY(${sql.param(locked.map((r) => r.id))}::text[])
            AND ticket_id IS NULL
          RETURNING id
        `,
      );
      return deleted.length;
    });
    deletedCheckIns += removed;
  }

  return { deletedCheckIns, leaseLost: false };
}

export async function deleteExpiredDemoUsersBatched(
  db: Db,
  onBatch?: () => Promise<boolean>,
): Promise<{ deletedUsers: number; leaseLost: boolean }> {
  let afterId = '';
  let deletedUsers = 0;

  while (true) {
    if (onBatch && !(await onBatch())) return { deletedUsers, leaseLost: true };
    const candidates = await queryRows<{ id: string }>(
      db,
      sql`
        SELECT id FROM users
        WHERE is_demo = true AND demo_expires_at <= clock_timestamp() AND id > ${afterId}
        ORDER BY id ASC LIMIT ${USER_BATCH_SIZE}
      `,
    );
    if (candidates.length === 0) break;
    afterId = candidates[candidates.length - 1]!.id;
    const candidateIds = candidates.map((r) => r.id);
    deletedUsers += await db.transaction((tx) => deleteExpiredDemoUserBatch(tx as unknown as Db, candidateIds));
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
      await lockRowsOfUsers(tdb, eligible.map((r) => r.id));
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
