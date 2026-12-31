import { sql } from 'drizzle-orm';
import { isPgId } from '@/db/int4';
import { queryRows, type Db } from '@/db/client';
import { checkDemoTransferAction } from '@/modules/demo';
import { enqueue } from '@/modules/outbox';
import {
  lockUsersForTransfer,
  markTransferExpiredTx,
  readDbClock,
  stripTransferInviteSealedToken,
} from './transfer-queries';
import {
  hashTransferToken,
  type DeclineTransferError,
  type DeclineTransferInput,
  type RecallTransferError,
  type RecallTransferInput,
  type TransferResult,
} from './transfer-types';

type ResolveTxOutcome<T, E> = { kind: 'ok'; value: T } | { kind: 'error'; error: E };

interface TransferRef {
  transfer_id: number;
  ticket_id: number;
  order_id: number;
  race_day_id: number;
}

async function preReadTransferRefByToken(db: Db, tokenHash: string): Promise<TransferRef | null> {
  const [row] = await queryRows<TransferRef>(
    db,
    sql`
      SELECT tt.id AS transfer_id, tt.ticket_id, t.order_id, t.race_day_id
      FROM ticket_transfers tt JOIN tickets t ON t.id = tt.ticket_id
      WHERE tt.token_hash = ${tokenHash}
    `,
  );
  return row ? {
    transfer_id: Number(row.transfer_id),
    ticket_id: Number(row.ticket_id),
    order_id: Number(row.order_id),
    race_day_id: Number(row.race_day_id),
  } : null;
}

async function preReadTransferRefById(db: Db, transferId: number): Promise<TransferRef | null> {
  const [row] = await queryRows<TransferRef>(
    db,
    sql`
      SELECT tt.id AS transfer_id, tt.ticket_id, t.order_id, t.race_day_id
      FROM ticket_transfers tt JOIN tickets t ON t.id = tt.ticket_id
      WHERE tt.id = ${transferId}
    `,
  );
  return row ? {
    transfer_id: Number(row.transfer_id),
    ticket_id: Number(row.ticket_id),
    order_id: Number(row.order_id),
    race_day_id: Number(row.race_day_id),
  } : null;
}

async function lockTransferForSimpleResolve(tdb: Db, ref: TransferRef, actorId: string) {
  // Canonical lock order: 1. race_days -> 5. users -> 6. orders -> 11. tickets -> 12. ticket_transfers
  await tdb.execute(sql`SELECT id FROM race_days WHERE id = ${ref.race_day_id} FOR SHARE`);
  const userMap = await lockUsersForTransfer(tdb, [actorId], 'FOR SHARE');
  const actor = userMap.get(actorId);
  const [order] = await queryRows<{ id: number; is_demo: boolean }>(
    tdb, sql`SELECT id, is_demo FROM orders WHERE id = ${ref.order_id} FOR SHARE`,
  );
  await tdb.execute(sql`SELECT id FROM tickets WHERE id = ${ref.ticket_id} FOR SHARE`);
  const [transfer] = await queryRows<{
    id: number; from_user_id: string | null; to_email: string; status: string; expires_at: Date | string;
  }>(
    tdb, sql`SELECT id, from_user_id, to_email, status, expires_at FROM ticket_transfers WHERE id = ${ref.transfer_id} FOR UPDATE`,
  );
  const now = await readDbClock(tdb);
  return { actor, order, transfer, now };
}

async function runRecallTransferTx(
  tdb: Db,
  ref: TransferRef,
  actorId: string,
): Promise<ResolveTxOutcome<{ status: 'recalled' }, RecallTransferError>> {
  const { actor, order, transfer, now } = await lockTransferForSimpleResolve(tdb, ref, actorId);
  if (!actor) return { kind: 'error', error: 'UNAUTHENTICATED' };
  if (!order || !transfer) return { kind: 'error', error: 'NOT_FOUND' };
  if (transfer.from_user_id !== actorId) return { kind: 'error', error: 'NOT_FOUND' };
  if (checkDemoTransferAction(actor, 'recallTransfer', { targetIsDemo: Boolean(order.is_demo) }) !== 'ALLOW') {
    return { kind: 'error', error: 'FORBIDDEN' };
  }
  if (transfer.status !== 'pending') return { kind: 'error', error: 'TRANSFER_NOT_PENDING' };
  if (new Date(transfer.expires_at).getTime() <= now.getTime()) {
    await markTransferExpiredTx(tdb, {
      transferId: ref.transfer_id,
      ticketId: ref.ticket_id,
      orderId: ref.order_id,
      fromUserId: transfer.from_user_id,
      now,
    });
    return { kind: 'error', error: 'TRANSFER_EXPIRED' };
  }
  await tdb.execute(sql`
    UPDATE ticket_transfers SET status = 'recalled'::ticket_transfer_status, resolved_at = ${now}
    WHERE id = ${ref.transfer_id}
  `);
  await stripTransferInviteSealedToken(tdb, ref.transfer_id);
  await enqueue(tdb, {
    kind: 'transfer_recalled_mail',
    payload: { transferId: ref.transfer_id, ticketId: ref.ticket_id, orderId: ref.order_id, toEmail: transfer.to_email },
    dedupeKey: `transfer_recalled_mail:${ref.transfer_id}`,
  });
  return { kind: 'ok', value: { status: 'recalled' } };
}

async function runDeclineTransferTx(
  tdb: Db,
  ref: TransferRef,
  actorId: string,
): Promise<ResolveTxOutcome<{ status: 'declined' }, DeclineTransferError>> {
  const { actor, order, transfer, now } = await lockTransferForSimpleResolve(tdb, ref, actorId);
  if (!actor) return { kind: 'error', error: 'UNAUTHENTICATED' };
  if (!actor.emailVerified) return { kind: 'error', error: 'EMAIL_NOT_VERIFIED' };
  if (!order || !transfer) return { kind: 'error', error: 'NOT_FOUND' };
  if (checkDemoTransferAction(actor, 'declineTransfer', { targetIsDemo: Boolean(order.is_demo) }) !== 'ALLOW') {
    return { kind: 'error', error: 'FORBIDDEN' };
  }
  if (transfer.from_user_id !== null && transfer.from_user_id === actorId) {
    return { kind: 'error', error: 'SELF_TRANSFER' };
  }
  if (actor.email.trim().toLowerCase() !== transfer.to_email) {
    return { kind: 'error', error: 'EMAIL_MISMATCH' };
  }
  if (transfer.status !== 'pending') return { kind: 'error', error: 'TRANSFER_NOT_PENDING' };
  if (new Date(transfer.expires_at).getTime() <= now.getTime()) {
    await markTransferExpiredTx(tdb, {
      transferId: ref.transfer_id,
      ticketId: ref.ticket_id,
      orderId: ref.order_id,
      fromUserId: transfer.from_user_id,
      now,
    });
    return { kind: 'error', error: 'TRANSFER_EXPIRED' };
  }
  await tdb.execute(sql`
    UPDATE ticket_transfers
    SET status = 'declined'::ticket_transfer_status, to_user_id = ${actorId}, resolved_at = ${now}
    WHERE id = ${ref.transfer_id}
  `);
  await stripTransferInviteSealedToken(tdb, ref.transfer_id);
  await enqueue(tdb, {
    kind: 'transfer_cancelled_mail',
    payload: { reason: 'declined', transferId: ref.transfer_id, ticketId: ref.ticket_id, orderId: ref.order_id, recipient: 'sender' },
    dedupeKey: `transfer_cancelled_mail:declined:${ref.transfer_id}`,
  });
  return { kind: 'ok', value: { status: 'declined' } };
}

export async function recallTransfer(
  db: Db,
  input: RecallTransferInput,
): Promise<TransferResult<{ status: 'recalled' }, RecallTransferError>> {
  if (!input.actorId) return { ok: false, error: 'UNAUTHENTICATED' };
  if (!isPgId(input.transferId)) return { ok: false, error: 'NOT_FOUND' };
  const ref = await preReadTransferRefById(db, input.transferId);
  if (!ref) return { ok: false, error: 'NOT_FOUND' };
  const outcome = await db.transaction((tx) => runRecallTransferTx(tx as unknown as Db, ref, input.actorId));
  return outcome.kind === 'ok' ? { ok: true, value: outcome.value } : { ok: false, error: outcome.error };
}

export async function declineTransfer(
  db: Db,
  input: DeclineTransferInput,
): Promise<TransferResult<{ status: 'declined' }, DeclineTransferError>> {
  if (!input.actorId) return { ok: false, error: 'UNAUTHENTICATED' };
  const tokenHash = hashTransferToken(input.token);
  if (!tokenHash) return { ok: false, error: 'NOT_FOUND' };
  const ref = await preReadTransferRefByToken(db, tokenHash);
  if (!ref) return { ok: false, error: 'NOT_FOUND' };
  const outcome = await db.transaction((tx) => runDeclineTransferTx(tx as unknown as Db, ref, input.actorId));
  return outcome.kind === 'ok' ? { ok: true, value: outcome.value } : { ok: false, error: outcome.error };
}
