import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { getTransferExpiryHours } from '@/modules/booking';
import { checkDemoTransferAction } from '@/modules/demo';
import { isSuppressedDemoEmail } from '@/modules/mail/guard';
import { enqueue } from '@/modules/outbox';
import {
  hasActiveResaleListingTx,
  lockUsersForTransfer,
  readDbClock,
  stripTransferInviteSealedToken,
} from './transfer-queries';
import {
  generateTransferToken,
  normalizeTransferEmail,
  sealTransferToken,
  type CreateTransferError,
  type CreateTransferInput,
  type CreateTransferValue,
  type TransferResult,
} from './transfer-types';

class CreateRollback extends Error {
  readonly code: CreateTransferError;
  constructor(code: CreateTransferError) {
    super(code);
    this.code = code;
  }
}

async function assertRecipientRealm(
  tdb: Db,
  actorIsDemo: boolean,
  toEmail: string,
): Promise<void> {
  const isInvalidDomain = isSuppressedDemoEmail(toEmail);
  if (actorIsDemo) {
    if (!isInvalidDomain) {
      const [existing] = await queryRows<{ is_demo: boolean }>(
        tdb,
        sql`SELECT is_demo FROM users WHERE lower(btrim(email)) = ${toEmail} LIMIT 1`,
      );
      if (!existing || !existing.is_demo) {
        throw new CreateRollback('FORBIDDEN');
      }
    }
    return;
  }
  if (isInvalidDomain) {
    throw new CreateRollback('FORBIDDEN');
  }
  const [existing] = await queryRows<{ is_demo: boolean }>(
    tdb,
    sql`SELECT is_demo FROM users WHERE lower(btrim(email)) = ${toEmail} LIMIT 1`,
  );
  if (existing?.is_demo) {
    throw new CreateRollback('FORBIDDEN');
  }
}

async function expireStalePendingTx(
  tdb: Db,
  pendingRows: ReadonlyArray<{ id: number; status: string; expires_at: Date | string }>,
  now: Date,
): Promise<void> {
  for (const row of pendingRows) {
    if (row.status !== 'pending') continue;
    if (new Date(row.expires_at).getTime() > now.getTime()) {
      throw new CreateRollback('TRANSFER_PENDING');
    }
    const id = Number(row.id);
    await tdb.execute(sql`
      UPDATE ticket_transfers
      SET status = 'expired'::ticket_transfer_status, resolved_at = ${now}
      WHERE id = ${id}
    `);
    await stripTransferInviteSealedToken(tdb, id);
  }
}

async function lockAndCheckCreateContext(
  tdb: Db,
  ref: { ticket_id: number; order_id: number; race_day_id: number },
  input: CreateTransferInput,
  toEmail: string,
) {
  // Canonical lock order: 1. race_days -> 5. users -> 6. orders -> 11. tickets -> 12. ticket_transfers -> 13. resale_listings
  const [day] = await queryRows<{ id: number; status: string; first_race_at: Date | string }>(
    tdb,
    sql`SELECT id, status, first_race_at FROM race_days WHERE id = ${ref.race_day_id} FOR SHARE`,
  );
  if (!day) throw new CreateRollback('NOT_FOUND');

  const userMap = await lockUsersForTransfer(tdb, [input.actorId], 'FOR UPDATE');
  const actor = userMap.get(input.actorId);
  if (!actor) throw new CreateRollback('UNAUTHENTICATED');

  const [order] = await queryRows<{ id: number; user_id: string | null; is_demo: boolean; package_id: number | null }>(
    tdb,
    sql`SELECT id, user_id, is_demo, package_id FROM orders WHERE id = ${ref.order_id} FOR SHARE`,
  );
  if (!order || order.user_id !== input.actorId) throw new CreateRollback('NOT_FOUND');

  const [ticket] = await queryRows<{ id: number; code: string; holder_id: string | null; status: string }>(
    tdb,
    sql`SELECT id, code, holder_id, status FROM tickets WHERE id = ${ref.ticket_id} FOR UPDATE`,
  );
  if (!ticket || ticket.code !== input.ticketCode) throw new CreateRollback('NOT_FOUND');

  const transferRows = await queryRows<{ id: number; status: string; expires_at: Date | string }>(
    tdb,
    sql`SELECT id, status, expires_at FROM ticket_transfers WHERE ticket_id = ${ref.ticket_id} ORDER BY id ASC FOR UPDATE`,
  );
  const onResale = await hasActiveResaleListingTx(tdb, ref.ticket_id);
  const now = await readDbClock(tdb);

  if (!actor.emailVerified) throw new CreateRollback('EMAIL_NOT_VERIFIED');
  if (checkDemoTransferAction(actor, 'createTransfer', { targetIsDemo: Boolean(order.is_demo) }) !== 'ALLOW') {
    throw new CreateRollback('FORBIDDEN');
  }
  await assertRecipientRealm(tdb, actor.isDemo, toEmail);
  if (ticket.holder_id !== input.actorId) throw new CreateRollback('TICKET_TRANSFERRED');
  if (actor.email.trim().toLowerCase() === toEmail) throw new CreateRollback('SELF_TRANSFER');
  if (order.package_id !== null) {
    throw new CreateRollback('BUNDLE_TICKET_NOT_TRANSFERABLE');
  }
  if (ticket.status !== 'valid') throw new CreateRollback('TICKET_NOT_VALID');
  const firstRaceAt = new Date(day.first_race_at);
  if (day.status === 'finished' || day.status === 'cancelled' || firstRaceAt.getTime() <= now.getTime()) {
    throw new CreateRollback('RACE_DAY_CLOSED');
  }
  if (onResale) throw new CreateRollback('TICKET_ON_RESALE');

  await expireStalePendingTx(tdb, transferRows, now);
  return { actor, orderId: Number(order.id), ticketId: Number(ticket.id), firstRaceAt, now };
}

async function runCreateTransferTx(
  tdb: Db,
  input: CreateTransferInput,
  toEmail: string,
): Promise<CreateTransferValue> {
  const [ref] = await queryRows<{ ticket_id: number; order_id: number; race_day_id: number }>(
    tdb,
    sql`SELECT id AS ticket_id, order_id, race_day_id FROM tickets WHERE code = ${input.ticketCode}`,
  );
  if (!ref) throw new CreateRollback('NOT_FOUND');

  const ctx = await lockAndCheckCreateContext(
    tdb,
    { ticket_id: Number(ref.ticket_id), order_id: Number(ref.order_id), race_day_id: Number(ref.race_day_id) },
    input,
    toEmail,
  );
  const expiryHours = await getTransferExpiryHours(tdb);
  const { token, tokenHash } = generateTransferToken();
  const [inserted] = await queryRows<{ id: number; expires_at: Date | string }>(
    tdb,
    sql`
      INSERT INTO ticket_transfers (ticket_id, from_user_id, to_email, token_hash, status, expires_at, created_at)
      VALUES (
        ${ctx.ticketId},
        ${input.actorId},
        ${toEmail},
        ${tokenHash},
        'pending'::ticket_transfer_status,
        LEAST(${ctx.now}::timestamptz + make_interval(hours => ${expiryHours}::int), ${ctx.firstRaceAt}::timestamptz),
        ${ctx.now}::timestamptz
      )
      RETURNING id, expires_at
    `,
  );
  const transferId = Number(inserted!.id);
  const expiresAt = new Date(inserted!.expires_at);
  const sealedToken = sealTransferToken(token, input.ticketSecret);
  await enqueue(tdb, {
    kind: 'transfer_invite_mail',
    payload: {
      transferId,
      ticketId: ctx.ticketId,
      orderId: ctx.orderId,
      toEmail,
      fromName: ctx.actor.name,
      locale: ctx.actor.locale,
      expiresAt: expiresAt.toISOString(),
      sealedToken,
    },
    dedupeKey: `transfer_invite_mail:${transferId}`,
  });
  return { transferId, ticketCode: input.ticketCode, toEmail, expiresAt };
}

export async function createTransfer(
  db: Db,
  input: CreateTransferInput,
): Promise<TransferResult<CreateTransferValue, CreateTransferError>> {
  if (!input.actorId) return { ok: false, error: 'UNAUTHENTICATED' };
  const toEmail = normalizeTransferEmail(input.toEmail);
  if (!toEmail) return { ok: false, error: 'INVALID_EMAIL' };
  try {
    const value = await db.transaction((tx) => runCreateTransferTx(tx as unknown as Db, input, toEmail));
    return { ok: true, value };
  } catch (err) {
    if (err instanceof CreateRollback) return { ok: false, error: err.code };
    throw err;
  }
}
