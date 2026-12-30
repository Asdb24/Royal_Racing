import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { countUserDayTickets, getLimits } from '@/modules/booking';
import { checkDemoTransferAction } from '@/modules/demo';
import { enqueue } from '@/modules/outbox';
import {
  hasActiveResaleListingTx,
  lockUsersForTransfer,
  markTransferExpiredTx,
  readDbClock,
  rotateTicketCodeTx,
  stripTransferInviteSealedToken,
} from './transfer-queries';
import {
  hashTransferToken,
  type AcceptTransferError,
  type AcceptTransferInput,
  type AcceptTransferValue,
  type TransferResult,
} from './transfer-types';

export interface TransferRef {
  transfer_id: number;
  ticket_id: number;
  order_id: number;
  race_day_id: number;
  from_user_id: string | null;
  seat_id: number;
}

type Outcome<T, E> = { kind: 'ok'; value: T } | { kind: 'error'; error: E };

async function preReadTransferRefByToken(db: Db, tokenHash: string): Promise<TransferRef | null> {
  const [row] = await queryRows<TransferRef>(
    db,
    sql`
      SELECT tt.id AS transfer_id, tt.ticket_id, t.order_id, t.race_day_id, tt.from_user_id, t.seat_id
      FROM ticket_transfers tt JOIN tickets t ON t.id = tt.ticket_id
      WHERE tt.token_hash = ${tokenHash}
    `,
  );
  return row ? {
    transfer_id: Number(row.transfer_id),
    ticket_id: Number(row.ticket_id),
    order_id: Number(row.order_id),
    race_day_id: Number(row.race_day_id),
    from_user_id: row.from_user_id,
    seat_id: Number(row.seat_id),
  } : null;
}

async function lockAcceptContext(tdb: Db, ref: TransferRef, actorId: string) {
  // Canonical lock order: 1. race_days -> 5. users (1 query ASC) -> 6. orders -> 9. seats -> 10. seat_claims -> 11. tickets -> 12. ticket_transfers -> 13. resale_listings
  const [day] = await queryRows<{ id: number; slug: string; status: string; first_race_at: Date | string }>(
    tdb, sql`SELECT id, slug, status, first_race_at FROM race_days WHERE id = ${ref.race_day_id} FOR SHARE`,
  );
  const userIds = ref.from_user_id ? [ref.from_user_id, actorId] : [actorId];
  const userMap = await lockUsersForTransfer(tdb, userIds, 'FOR UPDATE');
  const [order] = await queryRows<{ id: number; user_id: string | null; is_demo: boolean; package_id: number | null }>(
    tdb, sql`SELECT id, user_id, is_demo, package_id FROM orders WHERE id = ${ref.order_id} FOR SHARE`,
  );
  await tdb.execute(sql`SELECT id FROM seats WHERE id = ${ref.seat_id} FOR NO KEY UPDATE`);
  await tdb.execute(sql`SELECT 1 FROM seat_claims WHERE race_day_id = ${ref.race_day_id} AND seat_id = ${ref.seat_id} FOR UPDATE`);
  const [ticket] = await queryRows<{
    id: number; code: string; seat_id: number; race_day_id: number; holder_id: string | null; status: string;
  }>(
    tdb, sql`SELECT id, code, seat_id, race_day_id, holder_id, status FROM tickets WHERE id = ${ref.ticket_id} FOR UPDATE`,
  );
  const transferRows = await queryRows<{
    id: number; from_user_id: string | null; to_email: string; status: string; expires_at: Date | string;
  }>(
    tdb, sql`SELECT id, from_user_id, to_email, status, expires_at FROM ticket_transfers WHERE ticket_id = ${ref.ticket_id} ORDER BY id ASC FOR UPDATE`,
  );
  const onResale = await hasActiveResaleListingTx(tdb, ref.ticket_id);
  const now = await readDbClock(tdb);
  return { day, userMap, order, ticket, transferRows, onResale, now };
}

type LockedAccept = Awaited<ReturnType<typeof lockAcceptContext>>;

async function validateAcceptContext(
  tdb: Db,
  ref: TransferRef,
  actorId: string,
  ctx: LockedAccept,
): Promise<{ error: AcceptTransferError } | { transfer: LockedAccept['transferRows'][number]; ticket: NonNullable<LockedAccept['ticket']>; day: NonNullable<LockedAccept['day']> }> {
  if (!ctx.day || !ctx.order || !ctx.ticket) return { error: 'NOT_FOUND' };
  const actor = ctx.userMap.get(actorId);
  if (!actor) return { error: 'UNAUTHENTICATED' };
  if (!actor.emailVerified) return { error: 'EMAIL_NOT_VERIFIED' };
  const transfer = ctx.transferRows.find((r) => Number(r.id) === ref.transfer_id);
  if (!transfer) return { error: 'NOT_FOUND' };

  const fromUser = transfer.from_user_id ? ctx.userMap.get(transfer.from_user_id) : undefined;
  if (
    checkDemoTransferAction(actor, 'acceptTransfer', { targetIsDemo: Boolean(ctx.order.is_demo) }) !== 'ALLOW' ||
    (fromUser && Boolean(fromUser.isDemo) !== Boolean(actor.isDemo))
  ) {
    return { error: 'FORBIDDEN' };
  }
  if (transfer.status !== 'pending') return { error: 'TRANSFER_NOT_PENDING' };
  if (transfer.from_user_id !== null && transfer.from_user_id === actorId) return { error: 'SELF_TRANSFER' };
  if (actor.email.trim().toLowerCase() !== transfer.to_email) return { error: 'EMAIL_MISMATCH' };
  if (new Date(transfer.expires_at).getTime() <= ctx.now.getTime()) {
    await markTransferExpiredTx(tdb, {
      transferId: ref.transfer_id,
      ticketId: ref.ticket_id,
      orderId: ref.order_id,
      fromUserId: transfer.from_user_id,
      now: ctx.now,
    });
    return { error: 'TRANSFER_EXPIRED' };
  }
  if (
    transfer.from_user_id === null ||
    ctx.ticket.holder_id !== transfer.from_user_id ||
    ctx.order.user_id !== transfer.from_user_id ||
    Number(ctx.ticket.seat_id) !== ref.seat_id ||
    Number(ctx.ticket.race_day_id) !== ref.race_day_id
  ) {
    return { error: 'SENDER_NO_LONGER_OWNER' };
  }
  if (ctx.order.package_id !== null) return { error: 'TICKET_NOT_VALID' };
  if (ctx.ticket.status !== 'valid') return { error: 'TICKET_NOT_VALID' };
  if (ctx.day.status === 'finished' || ctx.day.status === 'cancelled' || new Date(ctx.day.first_race_at).getTime() <= ctx.now.getTime()) {
    return { error: 'RACE_DAY_CLOSED' };
  }
  if (ctx.onResale) return { error: 'TICKET_ON_RESALE' };
  return { transfer, ticket: ctx.ticket, day: ctx.day };
}

async function runAcceptTransferTx(
  tdb: Db,
  ref: TransferRef,
  actorId: string,
): Promise<Outcome<AcceptTransferValue, AcceptTransferError>> {
  const ctx = await lockAcceptContext(tdb, ref, actorId);
  const check = await validateAcceptContext(tdb, ref, actorId, ctx);
  if ('error' in check) return { kind: 'error', error: check.error };

  const limits = await getLimits(tdb);
  const currentCount = await countUserDayTickets(tdb, actorId, ref.race_day_id, ctx.now);
  if (currentCount + 1 > limits.ticketsPerDay) {
    return { kind: 'error', error: 'RECIPIENT_LIMIT_EXCEEDED' };
  }

  const rotated = await rotateTicketCodeTx(tdb, ref.ticket_id, check.ticket.code, actorId);
  const updatedClaims = await queryRows<{ seat_id: number }>(
    tdb,
    sql`
      UPDATE seat_claims SET user_id = ${actorId}
      WHERE race_day_id = ${ref.race_day_id} AND seat_id = ${ref.seat_id}
        AND order_id = ${ref.order_id} AND state = 'sold'
      RETURNING seat_id
    `,
  );
  if (updatedClaims.length !== 1) throw new Error('Seat claim invariant violation during acceptTransfer');
  await tdb.execute(sql`
    UPDATE ticket_transfers SET status = 'accepted'::ticket_transfer_status, to_user_id = ${actorId}, resolved_at = ${ctx.now}
    WHERE id = ${ref.transfer_id}
  `);
  await stripTransferInviteSealedToken(tdb, ref.transfer_id);

  await enqueue(tdb, {
    kind: 'transfer_accepted_mail',
    payload: { transferId: ref.transfer_id, ticketId: ref.ticket_id, orderId: ref.order_id, recipient: 'sender', fromUserId: check.transfer.from_user_id },
    dedupeKey: `transfer_accepted_mail:${ref.transfer_id}:sender`,
  });
  await enqueue(tdb, {
    kind: 'transfer_accepted_mail',
    payload: { transferId: ref.transfer_id, ticketId: ref.ticket_id, orderId: ref.order_id, recipient: 'recipient', toUserId: actorId },
    dedupeKey: `transfer_accepted_mail:${ref.transfer_id}:recipient`,
  });
  return { kind: 'ok', value: { ticketCode: rotated.code, raceDaySlug: check.day.slug, transferId: ref.transfer_id } };
}

export async function acceptTransfer(
  db: Db,
  input: AcceptTransferInput,
): Promise<TransferResult<AcceptTransferValue, AcceptTransferError>> {
  if (!input.actorId) return { ok: false, error: 'UNAUTHENTICATED' };
  const tokenHash = hashTransferToken(input.token);
  if (!tokenHash) return { ok: false, error: 'NOT_FOUND' };
  const ref = await preReadTransferRefByToken(db, tokenHash);
  if (!ref) return { ok: false, error: 'NOT_FOUND' };
  const outcome = await db.transaction((tx) => runAcceptTransferTx(tx as unknown as Db, ref, input.actorId));
  return outcome.kind === 'ok' ? { ok: true, value: outcome.value } : { ok: false, error: outcome.error };
}
