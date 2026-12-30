import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { enqueue } from './enqueue';

async function expireOneTransferTx(tdb: Db, transferId: number): Promise<boolean> {
  const [ref] = await queryRows<{
    ticket_id: number; order_id: number; race_day_id: number; from_user_id: string | null;
  }>(
    tdb,
    sql`
      SELECT tt.ticket_id, t.order_id, t.race_day_id, tt.from_user_id
      FROM ticket_transfers tt
      JOIN tickets t ON t.id = tt.ticket_id
      WHERE tt.id = ${transferId}
    `,
  );
  if (!ref) return false;

  // Canonical lock order: 1. race_days -> 5. users -> 6. orders -> 11. tickets -> 12. ticket_transfers
  await tdb.execute(sql`SELECT id FROM race_days WHERE id = ${Number(ref.race_day_id)} FOR SHARE`);
  if (ref.from_user_id) {
    await tdb.execute(sql`SELECT id FROM users WHERE id = ${ref.from_user_id} FOR SHARE`);
  }
  await tdb.execute(sql`SELECT id FROM orders WHERE id = ${Number(ref.order_id)} FOR SHARE`);
  await tdb.execute(sql`SELECT id FROM tickets WHERE id = ${Number(ref.ticket_id)} FOR SHARE`);
  const [transfer] = await queryRows<{
    id: number; status: string; expires_at: Date | string; from_user_id: string | null;
  }>(
    tdb,
    sql`SELECT id, status, expires_at, from_user_id FROM ticket_transfers WHERE id = ${transferId} FOR UPDATE`,
  );
  if (!transfer || transfer.status !== 'pending') return false;

  const [clockRow] = await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`);
  const now = new Date(clockRow!.now);
  if (new Date(transfer.expires_at).getTime() > now.getTime()) return false;

  await tdb.execute(sql`
    UPDATE ticket_transfers
    SET status = 'expired'::ticket_transfer_status, resolved_at = ${now}
    WHERE id = ${transferId}
  `);
  await tdb.execute(sql`
    UPDATE outbox
    SET payload = payload - 'sealedToken'
    WHERE kind = 'transfer_invite_mail'::outbox_kind
      AND (payload->>'transferId') = ${String(transferId)}
  `);
  if (transfer.from_user_id) {
    await enqueue(tdb, {
      kind: 'transfer_cancelled_mail',
      payload: {
        reason: 'expired',
        transferId,
        ticketId: Number(ref.ticket_id),
        orderId: Number(ref.order_id),
        recipient: 'sender',
      },
      dedupeKey: `transfer_cancelled_mail:expired:${transferId}`,
    });
  }
  return true;
}

export async function expirePendingTransfers(db: Db, limit = 100): Promise<number> {
  const candidates = await queryRows<{ id: number }>(
    db,
    sql`
      SELECT id FROM ticket_transfers
      WHERE status = 'pending' AND expires_at <= clock_timestamp()
      ORDER BY id
      LIMIT ${limit}
    `,
  );
  let expiredCount = 0;
  for (const row of candidates) {
    try {
      if (await db.transaction((tx) => expireOneTransferTx(tx as unknown as Db, Number(row.id)))) {
        expiredCount++;
      }
    } catch (err) {
      console.error(
        `expirePendingTransfers failed transferId=${row.id}:`,
        err instanceof Error ? err.name : 'UnknownError',
      );
    }
  }
  return expiredCount;
}
