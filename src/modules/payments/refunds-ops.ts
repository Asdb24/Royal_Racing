import { and, eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { orderAddOns, orders, refunds, seatClaims, tickets } from '@/db/schema';
import { standDisplayName, type TrackDirection } from '@/lib/stand-names';
import { issueAdjustment, loadPrimaryRaceName, type InvoiceLine, type LocalizedText } from '@/modules/invoicing';
import { enqueue } from '@/modules/outbox';
import {
  applyRefundWebhookEvent,
  dispatchRefundToGateway,
  formatRefundIdempotencyKey,
  type RefundWebhookOutcome,
} from './refund-dispatch';
import { selectSettlingPayment } from './settling-payment';

export {
  applyRefundWebhookEvent,
  dispatchRefundToGateway,
  formatRefundIdempotencyKey,
  type RefundWebhookOutcome,
};

export interface RefundOrderTarget {
  orderId: number; reason: 'admin' | 'race_day_cancelled'; refundKey: string; note: string; actorId?: string;
}
export interface RefundTxResult {
  refundId: number | null; refundMinor: number; skipped: boolean; authError?: 'UNAUTHENTICATED' | 'FORBIDDEN';
}

interface RefundLoadContext {
  raceDayId: number; onDate: string; direction: TrackDirection; venueName: LocalizedText; raceName: LocalizedText;
  orderId: number; userId: string | null; currency: 'USD' | 'JPY';
  succeededPaymentId: number; paymentAmountMinor: number; paymentAlreadyRefundedMinor: number;
  hasRemainingUsedTickets: boolean;
  activeTickets: Array<{
    id: number; code: string; seat_id: number; status: 'valid' | 'used';
    used_at: Date | string | null; price_minor: number;
    stand_code: 'bend' | 'main' | 'finish' | 'standing'; stand_kind: 'reserved' | 'general';
    row: string; number: number;
  }>;
  activeAddOns: Array<{ id: number; kind: 'parking' | 'meal' | 'shuttle'; name_en: string; name_ja: string; name_vi: string; quantity: number; unit_minor: number }>;
  now: Date;
}

async function lockUsersAndVerifyActor(
  tdb: Db,
  actorId: string | undefined,
  orderUserId: string | null,
): Promise<'OK' | 'UNAUTHENTICATED' | 'FORBIDDEN'> {
  const userIds = [...new Set([...(actorId ? [actorId] : []), ...(orderUserId ? [orderUserId] : [])])].sort();
  if (userIds.length === 0) return actorId ? 'UNAUTHENTICATED' : 'OK';
  const idList = sql.join(userIds.map((id) => sql`${id}`), sql`, `);
  const locked = await queryRows<{ id: string; email_verified: boolean; role: string }>(
    tdb,
    sql`SELECT id, email_verified, role FROM users WHERE id IN (${idList}) ORDER BY id FOR UPDATE`,
  );
  if (!actorId) return 'OK';
  const actorRow = locked.find((u) => u.id === actorId);
  if (!actorRow) return 'UNAUTHENTICATED';
  if (!actorRow.email_verified || actorRow.role !== 'admin') return 'FORBIDDEN';
  return 'OK';
}

async function lockRefundOrderContext(
  tdb: Db,
  target: RefundOrderTarget,
): Promise<RefundLoadContext | { skipped: true; refundId: number | null; authError?: 'UNAUTHENTICATED' | 'FORBIDDEN' }> {
  const ref = (await queryRows<{ race_day_id: number; user_id: string | null }>(tdb, sql`SELECT race_day_id, user_id FROM orders WHERE id = ${target.orderId}`))[0];
  if (!ref) return { skipped: true, refundId: null };
  // Canonical lock order: race_days -> users (sorted actorId + order.userId) -> orders -> payments -> seats -> tickets
  const day = (await queryRows<{ on_date: string; direction: TrackDirection; venue_name_en: string; venue_name_ja: string | null }>(
    tdb, sql`SELECT rd.on_date, v.direction, v.name_en AS venue_name_en, v.name_ja AS venue_name_ja FROM race_days rd JOIN venues v ON v.id = rd.venue_id WHERE rd.id = ${ref.race_day_id} FOR SHARE OF rd`,
  ))[0]!;
  const auth = await lockUsersAndVerifyActor(tdb, target.actorId, ref.user_id);
  if (auth !== 'OK') return { skipped: true, refundId: null, authError: auth };
  const order = (await queryRows<{ id: number; user_id: string | null; status: string; currency: 'USD' | 'JPY'; total_minor: number }>(
    tdb, sql`SELECT id, user_id, status, currency, total_minor FROM orders WHERE id = ${target.orderId} FOR UPDATE`,
  ))[0];
  if (!order) return { skipped: true, refundId: null };
  const existing = (await queryRows<{ id: number }>(tdb, sql`SELECT id FROM refunds WHERE key = ${target.refundKey}`))[0];
  if (existing) return { skipped: true, refundId: Number(existing.id) };
  if (order.status !== 'paid' && order.status !== 'partially_refunded') return { skipped: true, refundId: null };
  const settling = await selectSettlingPayment(tdb, { id: Number(order.id), currency: order.currency, totalMinor: Number(order.total_minor) });
  if (!settling) return { skipped: true, refundId: null };
  const seatRows = await queryRows<{ seat_id: number }>(tdb, sql`SELECT seat_id FROM order_items WHERE order_id = ${order.id} ORDER BY seat_id`);
  if (seatRows.length > 0) {
    const sList = sql.join(seatRows.map((s) => sql`${Number(s.seat_id)}::int`), sql`, `);
    await tdb.execute(sql`SELECT id FROM seats WHERE id IN (${sList}) ORDER BY id FOR NO KEY UPDATE`);
  }
  const allTickets = await queryRows<Omit<RefundLoadContext['activeTickets'][number], 'status'> & { status: 'valid' | 'used' | 'cancelled' }>(tdb, sql`
    SELECT t.id, t.code, t.seat_id, t.status, t.used_at, oi.price_minor, st.code AS stand_code, st.kind AS stand_kind, s.row, s.number
    FROM tickets t JOIN order_items oi ON oi.id = t.order_item_id
    JOIN stands st ON st.id = oi.stand_id JOIN seats s ON s.id = t.seat_id
    WHERE t.order_id = ${order.id} ORDER BY t.id FOR UPDATE OF t
  `);
  const includeUsed = target.reason === 'race_day_cancelled';
  const hasRemainingUsedTickets = includeUsed ? false : allTickets.some((t) => t.status === 'used');
  const activeTickets = allTickets.filter(
    (t): t is RefundLoadContext['activeTickets'][number] => t.status === 'valid' || (includeUsed && t.status === 'used'),
  );
  const activeAddOns = (includeUsed || !hasRemainingUsedTickets)
    ? await queryRows<RefundLoadContext['activeAddOns'][number]>(tdb, sql`
        SELECT oa.id, a.kind, a.name_en, a.name_ja, a.name_vi, oa.quantity, oa.unit_minor
        FROM order_add_ons oa JOIN race_day_add_ons rdao ON rdao.id = oa.race_day_add_on_id
        JOIN add_ons a ON a.id = rdao.add_on_id
        WHERE oa.order_id = ${order.id} AND oa.cancelled_at IS NULL ORDER BY oa.id
      `)
    : [];
  if (activeTickets.length === 0 && activeAddOns.length === 0) return { skipped: true, refundId: null };
  const now = new Date((await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  const venueName: LocalizedText = { en: day.venue_name_en, ja: day.venue_name_ja ?? day.venue_name_en, vi: day.venue_name_en };
  const raceName = await loadPrimaryRaceName(tdb, Number(ref.race_day_id), venueName);
  return {
    raceDayId: Number(ref.race_day_id), onDate: day.on_date, direction: day.direction, venueName, raceName,
    orderId: Number(order.id), userId: order.user_id, currency: order.currency,
    succeededPaymentId: settling.id, paymentAmountMinor: settling.amountMinor,
    paymentAlreadyRefundedMinor: settling.refundedMinor,
    hasRemainingUsedTickets, activeTickets, activeAddOns, now,
  };
}

async function applyFullOrderCancellation(tdb: Db, ctx: RefundLoadContext): Promise<{ lines: InvoiceLine[]; totalRefund: number }> {
  const lines: InvoiceLine[] = [];
  let totalRefund = 0;
  for (const t of ctx.activeTickets) {
    const amt = Number(t.price_minor);
    totalRefund += amt;
    lines.push({
      kind: 'ticket', raceName: ctx.raceName, venueName: ctx.venueName, standName: standDisplayName(t.stand_code, ctx.direction),
      raceDate: ctx.onDate, seatLabels: t.stand_kind === 'reserved' ? [`${t.row}${Number(t.number)}`] : [],
      unitMinor: -amt, quantity: 1, totalMinor: -amt,
    });
    await tdb.update(tickets).set(
      t.status === 'used'
        ? { status: 'cancelled', cancelledAt: ctx.now, usedAt: t.used_at ? new Date(t.used_at) : ctx.now }
        : { status: 'cancelled', cancelledAt: ctx.now },
    ).where(eq(tickets.id, Number(t.id)));
    await tdb.delete(seatClaims).where(and(eq(seatClaims.raceDayId, ctx.raceDayId), eq(seatClaims.seatId, Number(t.seat_id)), eq(seatClaims.orderId, ctx.orderId)));
  }
  for (const ao of ctx.activeAddOns) {
    const amt = Number(ao.unit_minor) * Number(ao.quantity);
    totalRefund += amt;
    lines.push({
      kind: 'add_on', addOnKind: ao.kind, name: { en: ao.name_en, ja: ao.name_ja, vi: ao.name_vi },
      venueName: ctx.venueName, raceDate: ctx.onDate, unitMinor: -amt, quantity: 1, totalMinor: -amt,
    });
    await tdb.update(orderAddOns).set({ cancelledAt: ctx.now }).where(eq(orderAddOns.id, Number(ao.id)));
  }
  return { lines, totalRefund };
}

export async function refundRemainingOrderTx(tdb: Db, target: RefundOrderTarget): Promise<RefundTxResult> {
  const ctx = await lockRefundOrderContext(tdb, target);
  if ('skipped' in ctx) return { refundId: ctx.refundId, refundMinor: 0, skipped: true, authError: ctx.authError };
  const { lines, totalRefund } = await applyFullOrderCancellation(tdb, ctx);
  if (ctx.paymentAlreadyRefundedMinor + totalRefund > ctx.paymentAmountMinor) {
    throw new Error('Refund invariant violation: total refunds would exceed payment amount');
  }
  const nextStatus = ctx.hasRemainingUsedTickets ? 'partially_refunded' : 'refunded';
  await tdb.update(orders).set({ status: nextStatus }).where(eq(orders.id, ctx.orderId));
  const [inserted] = await tdb.insert(refunds).values({
    paymentId: ctx.succeededPaymentId, orderId: ctx.orderId, amountMinor: totalRefund,
    reason: target.reason, note: target.note, key: target.refundKey, status: 'queued', attempt: 1,
  }).returning({ id: refunds.id });
  const refundId = inserted!.id;
  const reasonText: LocalizedText = target.reason === 'race_day_cancelled'
    ? { en: 'Race day cancelled by organiser (100% refund).', ja: '主催者都合による開催中止（全額返金）。', vi: 'Ban tổ chức huỷ ngày đua (hoàn 100%).' }
    : { en: 'Full refund issued by Royal Racing.', ja: 'Royal Racingによる全額返金。', vi: 'Royal Racing hoàn lại toàn bộ tiền.' };
  const adjustment = await issueAdjustment(tdb, refundId, { reason: reasonText, lines, amountMinor: totalRefund, paymentStatus: nextStatus, issuedAt: ctx.now });
  await enqueue(tdb, { kind: 'send_refund', payload: { refundId, attempt: 1 }, dedupeKey: `send_refund:${refundId}:1` });
  if (ctx.userId) {
    await enqueue(tdb, {
      kind: 'ticket_cancelled_mail',
      payload: { orderId: ctx.orderId, ticketCode: ctx.activeTickets.map((t) => t.code).join(', '), refundMinor: totalRefund, currency: ctx.currency, adjustmentId: adjustment.id },
      dedupeKey: `ticket_cancelled_mail:${target.refundKey}`,
    });
  }
  return { refundId, refundMinor: totalRefund, skipped: false };
}
