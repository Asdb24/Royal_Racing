import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import type { Locale, Result, Role, Viewer } from '@/modules/identity';
import { refundOrder, selectSettlingPayment } from '@/modules/payments';
import { requireActor, verifyActorRow } from '../actor';
import { recordAudit } from '../audit';
import type { Currency } from '../types';
import { computeAdminRefundPreview } from './refund-preview';
import type {
  AdminRefundOrderError,
  AdminRefundOrderResult,
  OrderStatus,
  TicketStatus,
} from './types';

const MAX_PG_INT4 = 2_147_483_647;
const MAX_NOTE_LENGTH = 500;

class RefundRollbackError extends Error {
  readonly payload: AdminRefundOrderError;
  constructor(payload: AdminRefundOrderError) {
    super('Refund rollback');
    this.payload = payload;
  }
}

interface LockedUserRow {
  id: string;
  name: string;
  email: string;
  email_verified: boolean;
  role: Role;
  locale: Locale;
}

async function lockUsersAndVerifyAdmin(
  tdb: Db,
  actorId: string,
  buyerId: string | null,
): Promise<Result<Viewer, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const ids = [...new Set(buyerId ? [actorId, buyerId] : [actorId])].sort();
  const rows: LockedUserRow[] = [];
  for (const id of ids) {
    const mode = buyerId !== null && id === buyerId ? sql`FOR UPDATE` : sql`FOR SHARE`;
    const found = await queryRows<LockedUserRow>(
      tdb,
      sql`SELECT id, name, email, email_verified, role, locale FROM users WHERE id = ${id} ${mode}`,
    );
    if (found[0]) rows.push(found[0]);
  }
  const actorRow = rows.find((r) => r.id === actorId);
  return verifyActorRow(
    actorRow
      ? {
          id: actorRow.id,
          name: actorRow.name,
          email: actorRow.email,
          emailVerified: actorRow.email_verified,
          role: actorRow.role,
          locale: actorRow.locale,
        }
      : undefined,
    ['admin'],
  );
}

async function lockOrderAndRows(tdb: Db, orderId: number) {
  const orderRow = (
    await queryRows<{ id: number; status: OrderStatus; currency: Currency; total_minor: number }>(
      tdb,
      sql`SELECT id, status, currency, total_minor FROM orders WHERE id = ${orderId} FOR UPDATE`,
    )
  )[0];
  if (!orderRow) throw new RefundRollbackError('NOT_FOUND');

  // Canonical lock order: race_days -> users -> orders -> payments -> seats -> tickets.
  const settling = await selectSettlingPayment(tdb, {
    id: Number(orderRow.id),
    currency: orderRow.currency,
    totalMinor: Number(orderRow.total_minor),
  });

  const seatRows = await queryRows<{ seat_id: number }>(
    tdb,
    sql`SELECT seat_id FROM order_items WHERE order_id = ${orderId} ORDER BY seat_id`,
  );
  if (seatRows.length > 0) {
    const sList = sql.join(seatRows.map((s) => sql`${Number(s.seat_id)}::int`), sql`, `);
    await tdb.execute(sql`SELECT id FROM seats WHERE id IN (${sList}) ORDER BY id FOR NO KEY UPDATE`);
  }

  const ticketRows = await queryRows<{ status: TicketStatus; price_minor: number }>(
    tdb,
    sql`
      SELECT t.status, oi.price_minor
      FROM tickets t JOIN order_items oi ON oi.id = t.order_item_id
      WHERE t.order_id = ${orderId} ORDER BY t.id FOR UPDATE OF t
    `,
  );
  const addOnRows = await queryRows<{
    cancelled_at: Date | string | null;
    unit_minor: number;
    quantity: number;
  }>(
    tdb,
    sql`SELECT cancelled_at, unit_minor, quantity FROM order_add_ons WHERE order_id = ${orderId} ORDER BY id`,
  );
  return { orderRow, settling, ticketRows, addOnRows };
}

async function loadLockedPreview(tdb: Db, orderId: number) {
  const { orderRow, settling, ticketRows, addOnRows } = await lockOrderAndRows(tdb, orderId);
  const existing = (
    await queryRows<{ id: number }>(tdb, sql`SELECT id FROM refunds WHERE key = ${`admin_order:${orderId}`}`)
  )[0];
  const preview = computeAdminRefundPreview({
    orderStatus: orderRow.status,
    currency: orderRow.currency,
    hasSettlingPayment: settling !== null,
    alreadyRefunded: Boolean(existing),
    tickets: ticketRows.map((t) => ({ status: t.status, priceMinor: Number(t.price_minor) })),
    addOns: addOnRows.map((a) => ({
      cancelledAt: a.cancelled_at ? new Date(a.cancelled_at) : null,
      totalMinor: Number(a.unit_minor) * Number(a.quantity),
    })),
  });
  return { orderRow, preview };
}

function mapPaymentsRefundError(error: 'NOT_FOUND' | 'NOTE_REQUIRED' | 'NOT_REFUNDABLE'): AdminRefundOrderError {
  return error;
}

async function runAdminRefundTx(
  tdb: Db,
  actor: Viewer,
  input: { orderId: number; expectedAmountMinor: number; note: string },
): Promise<AdminRefundOrderResult> {
  const ref = (
    await queryRows<{ race_day_id: number; user_id: string | null }>(
      tdb,
      sql`SELECT race_day_id, user_id FROM orders WHERE id = ${input.orderId}`,
    )
  )[0];
  if (ref) {
    await tdb.execute(sql`SELECT id FROM race_days WHERE id = ${Number(ref.race_day_id)} FOR SHARE`);
  }
  const auth = await lockUsersAndVerifyAdmin(tdb, actor.id, ref?.user_id ?? null);
  if (!auth.ok) throw new RefundRollbackError(auth.error);
  if (!ref) throw new RefundRollbackError('NOT_FOUND');

  const { orderRow, preview } = await loadLockedPreview(tdb, input.orderId);
  if (preview.alreadyRefunded) throw new RefundRollbackError('ALREADY_REFUNDED');
  if (!preview.canRefund) throw new RefundRollbackError('NOT_REFUNDABLE');
  if (preview.amountMinor !== input.expectedAmountMinor) {
    throw new RefundRollbackError({ code: 'AMOUNT_CHANGED', latestAmountMinor: preview.amountMinor });
  }

  const res = await refundOrder(tdb, { orderId: input.orderId, actorId: auth.value.id, note: input.note });
  if (!res.ok) throw new RefundRollbackError(mapPaymentsRefundError(res.error));
  if (res.value.alreadyRefunded) throw new RefundRollbackError('ALREADY_REFUNDED');

  await recordAudit(tdb, {
    actorId: auth.value.id,
    action: 'order.refund',
    entity: 'order',
    entityId: String(input.orderId),
    before: { status: orderRow.status },
    after: { refundId: res.value.refundId, refundMinor: res.value.refundMinor, currency: orderRow.currency, note: input.note },
  });
  return {
    orderId: input.orderId,
    refundId: res.value.refundId,
    refundMinor: res.value.refundMinor,
    currency: orderRow.currency,
    alreadyRefunded: false,
  };
}

export async function adminRefundOrder(
  db: Db,
  actor: Viewer | null,
  input: { orderId: number; expectedAmountMinor: number; note: string },
): Promise<Result<AdminRefundOrderResult, AdminRefundOrderError>> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;

  const trimmedNote = input.note.trim();
  if (trimmedNote.length === 0) return { ok: false, error: 'NOTE_REQUIRED' };
  if (trimmedNote.length > MAX_NOTE_LENGTH) return { ok: false, error: 'NOTE_TOO_LONG' };
  if (!Number.isInteger(input.orderId) || input.orderId <= 0 || input.orderId > MAX_PG_INT4) {
    return { ok: false, error: 'NOT_FOUND' };
  }

  try {
    const value = await db.transaction((tx) =>
      runAdminRefundTx(tx as unknown as Db, preAuth.value, {
        orderId: input.orderId,
        expectedAmountMinor: input.expectedAmountMinor,
        note: trimmedNote,
      }),
    );
    return { ok: true, value };
  } catch (err) {
    if (err instanceof RefundRollbackError) return { ok: false, error: err.payload };
    throw err;
  }
}
