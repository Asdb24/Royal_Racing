import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { countUserDayTickets, getLimits } from '@/modules/booking';
import { checkDemoTransferAction } from '@/modules/demo';
import { enqueue } from '@/modules/outbox';
import { lockUsersForTransfer, readDbClock, rotateTicketCodeTx } from './transfer-queries';
import type {
  ReturnTransferredTicketError,
  ReturnTransferredTicketInput,
  ReturnTransferredTicketValue,
  TransferResult,
} from './transfer-types';

class ReturnRollback extends Error {
  readonly code: ReturnTransferredTicketError;
  constructor(code: ReturnTransferredTicketError) {
    super(code);
    this.code = code;
  }
}

interface ReturnRef {
  ticketId: number;
  orderId: number;
  raceDayId: number;
  seatId: number;
  originalBuyerId: string | null;
}

async function lockReturnContext(tdb: Db, ref: ReturnRef, input: ReturnTransferredTicketInput) {
  // Canonical lock order: 1. race_days -> 5. users (1 query ASC) -> 6. orders -> 9. seats -> 10. seat_claims -> 11. tickets -> 12. ticket_transfers
  const [day] = await queryRows<{ id: number; slug: string; status: string; first_race_at: Date | string }>(
    tdb, sql`SELECT id, slug, status, first_race_at FROM race_days WHERE id = ${ref.raceDayId} FOR SHARE`,
  );
  if (!day) throw new ReturnRollback('NOT_FOUND');

  const userIds = ref.originalBuyerId ? [input.actorId, ref.originalBuyerId] : [input.actorId];
  const userMap = await lockUsersForTransfer(tdb, userIds, 'FOR UPDATE');
  const actor = userMap.get(input.actorId);
  if (!actor) throw new ReturnRollback('UNAUTHENTICATED');

  const [order] = await queryRows<{ id: number; user_id: string | null; is_demo: boolean }>(
    tdb, sql`SELECT id, user_id, is_demo FROM orders WHERE id = ${ref.orderId} FOR SHARE`,
  );
  if (!order) throw new ReturnRollback('NOT_FOUND');

  await tdb.execute(sql`SELECT id FROM seats WHERE id = ${ref.seatId} FOR NO KEY UPDATE`);
  await tdb.execute(sql`SELECT 1 FROM seat_claims WHERE race_day_id = ${ref.raceDayId} AND seat_id = ${ref.seatId} FOR UPDATE`);
  const [ticket] = await queryRows<{ id: number; code: string; holder_id: string | null; status: string }>(
    tdb, sql`SELECT id, code, holder_id, status FROM tickets WHERE id = ${ref.ticketId} FOR UPDATE`,
  );
  const transferRows = await queryRows<{ id: number; status: string }>(
    tdb, sql`SELECT id, status FROM ticket_transfers WHERE ticket_id = ${ref.ticketId} ORDER BY id ASC FOR UPDATE`,
  );
  const now = await readDbClock(tdb);
  return { day, actor, order, ticket, transferRows, now };
}

async function persistTicketReturnTx(
  tdb: Db,
  ref: ReturnRef,
  actorId: string,
  originalBuyerId: string,
  oldCode: string,
  transferRows: ReadonlyArray<{ id: number; status: string }>,
  now: Date,
) {
  const accepted = [...transferRows].reverse().find((r) => r.status === 'accepted');
  if (accepted) {
    await tdb.execute(sql`
      UPDATE ticket_transfers SET status = 'returned'::ticket_transfer_status, resolved_at = ${now}
      WHERE id = ${Number(accepted.id)}
    `);
  }
  const rotated = await rotateTicketCodeTx(tdb, ref.ticketId, oldCode, originalBuyerId);
  const updatedClaims = await queryRows<{ seat_id: number }>(
    tdb,
    sql`
      UPDATE seat_claims SET user_id = ${originalBuyerId}
      WHERE race_day_id = ${ref.raceDayId} AND seat_id = ${ref.seatId}
        AND order_id = ${ref.orderId} AND state = 'sold'
      RETURNING seat_id
    `,
  );
  if (updatedClaims.length !== 1) {
    throw new Error('Seat claim invariant violation during returnTransferredTicket');
  }
  await enqueue(tdb, {
    kind: 'transfer_returned_mail',
    payload: { ticketId: ref.ticketId, orderId: ref.orderId, recipient: 'sender', toUserId: originalBuyerId },
    dedupeKey: `transfer_returned_mail:${ref.ticketId}:${rotated.qrVersion}:sender`,
  });
  await enqueue(tdb, {
    kind: 'transfer_returned_mail',
    payload: { ticketId: ref.ticketId, orderId: ref.orderId, recipient: 'recipient', toUserId: actorId },
    dedupeKey: `transfer_returned_mail:${ref.ticketId}:${rotated.qrVersion}:recipient`,
  });
  return rotated;
}

async function applyTicketReturnTx(
  tdb: Db,
  ref: ReturnRef,
  input: ReturnTransferredTicketInput,
  ctx: Awaited<ReturnType<typeof lockReturnContext>>,
): Promise<ReturnTransferredTicketValue> {
  if (!ctx.ticket || ctx.ticket.code !== input.ticketCode || ctx.ticket.holder_id !== input.actorId) {
    throw new ReturnRollback('NOT_FOUND');
  }
  if (checkDemoTransferAction(ctx.actor, 'returnTransferredTicket', { targetIsDemo: Boolean(ctx.order.is_demo) }) !== 'ALLOW') {
    throw new ReturnRollback('FORBIDDEN');
  }
  if (ctx.order.user_id === input.actorId) throw new ReturnRollback('NOT_TRANSFERRED_TICKET');
  if (ctx.order.user_id === null || ctx.order.user_id !== ref.originalBuyerId) {
    throw new ReturnRollback('ORIGINAL_BUYER_DELETED');
  }
  if (ctx.ticket.status !== 'valid') throw new ReturnRollback('TICKET_NOT_VALID');
  if (
    ctx.day.status === 'finished' ||
    ctx.day.status === 'cancelled' ||
    new Date(ctx.day.first_race_at).getTime() <= ctx.now.getTime()
  ) {
    throw new ReturnRollback('RACE_DAY_CLOSED');
  }
  const limits = await getLimits(tdb);
  const buyerCount = await countUserDayTickets(tdb, ctx.order.user_id, ref.raceDayId, ctx.now);
  if (buyerCount + 1 > limits.ticketsPerDay) {
    throw new ReturnRollback('ORIGINAL_BUYER_LIMIT_EXCEEDED');
  }
  const rotated = await persistTicketReturnTx(
    tdb, ref, input.actorId, ctx.order.user_id, ctx.ticket.code, ctx.transferRows, ctx.now,
  );
  return { ticketCode: rotated.code, raceDaySlug: ctx.day.slug };
}

async function runReturnTransferTx(
  tdb: Db,
  input: ReturnTransferredTicketInput,
): Promise<ReturnTransferredTicketValue> {
  const [row] = await queryRows<{
    ticket_id: number; order_id: number; race_day_id: number; seat_id: number; original_buyer_id: string | null;
  }>(
    tdb,
    sql`
      SELECT t.id AS ticket_id, t.order_id, t.race_day_id, t.seat_id, o.user_id AS original_buyer_id
      FROM tickets t JOIN orders o ON o.id = t.order_id
      WHERE t.code = ${input.ticketCode}
    `,
  );
  if (!row) throw new ReturnRollback('NOT_FOUND');
  const ref: ReturnRef = {
    ticketId: Number(row.ticket_id),
    orderId: Number(row.order_id),
    raceDayId: Number(row.race_day_id),
    seatId: Number(row.seat_id),
    originalBuyerId: row.original_buyer_id,
  };
  const ctx = await lockReturnContext(tdb, ref, input);
  return applyTicketReturnTx(tdb, ref, input, ctx);
}

export async function returnTransferredTicket(
  db: Db,
  input: ReturnTransferredTicketInput,
): Promise<TransferResult<ReturnTransferredTicketValue, ReturnTransferredTicketError>> {
  if (!input.actorId) return { ok: false, error: 'UNAUTHENTICATED' };
  try {
    const value = await db.transaction((tx) => runReturnTransferTx(tx as unknown as Db, input));
    return { ok: true, value };
  } catch (err) {
    if (err instanceof ReturnRollback) return { ok: false, error: err.code };
    throw err;
  }
}
