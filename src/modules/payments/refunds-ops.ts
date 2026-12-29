import { and, eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { orderAddOns, orders, paymentEvents, refunds, seatClaims, tickets } from '@/db/schema';
import {
  issueAdjustment,
  loadPrimaryRaceName,
  standDisplayName,
  type InvoiceLine,
  type LocalizedText,
} from '@/modules/invoicing';
import { enqueue, sanitizeErrorMessage } from '@/modules/outbox';
import type { RefundWebhookEvent } from './events';
import { getGateway, type PaymentGatewayRegistry } from './gateways';
import { selectSettlingPayment } from './settling-payment';

export interface RefundOrderTarget {
  orderId: number; reason: 'admin' | 'race_day_cancelled'; refundKey: string; note: string;
}
export interface RefundTxResult { refundId: number | null; refundMinor: number; skipped: boolean; }

export function formatRefundIdempotencyKey(key: string, keyVersion: number): string {
  return keyVersion <= 1 ? key : `${key}:retry:${keyVersion}`;
}

interface RefundLoadContext {
  raceDayId: number; onDate: string; venueName: LocalizedText; raceName: LocalizedText;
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

async function lockRefundOrderContext(tdb: Db, target: RefundOrderTarget): Promise<RefundLoadContext | { skipped: true; refundId: number | null }> {
  const ref = (await queryRows<{ race_day_id: number; user_id: string | null }>(tdb, sql`SELECT race_day_id, user_id FROM orders WHERE id = ${target.orderId}`))[0];
  if (!ref) return { skipped: true, refundId: null };
  // Canonical lock order: race_days -> users -> orders -> payments -> seats -> tickets
  const day = (await queryRows<{ on_date: string; venue_name_en: string; venue_name_ja: string | null }>(
    tdb, sql`SELECT rd.on_date, v.name_en AS venue_name_en, v.name_ja AS venue_name_ja FROM race_days rd JOIN venues v ON v.id = rd.venue_id WHERE rd.id = ${ref.race_day_id} FOR SHARE OF rd`,
  ))[0]!;
  if (ref.user_id) await tdb.execute(sql`SELECT id FROM users WHERE id = ${ref.user_id} FOR UPDATE`);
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
    (t): t is RefundLoadContext['activeTickets'][number] =>
      t.status === 'valid' || (includeUsed && t.status === 'used'),
  );
  const includeAddOns = includeUsed || !hasRemainingUsedTickets;
  const activeAddOns = includeAddOns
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
    raceDayId: Number(ref.race_day_id), onDate: day.on_date, venueName, raceName,
    orderId: Number(order.id), userId: order.user_id, currency: order.currency,
    succeededPaymentId: settling.id, paymentAmountMinor: settling.amountMinor,
    paymentAlreadyRefundedMinor: settling.refundedMinor,
    hasRemainingUsedTickets,
    activeTickets, activeAddOns, now,
  };
}

async function applyFullOrderCancellation(tdb: Db, ctx: RefundLoadContext): Promise<{ lines: InvoiceLine[]; totalRefund: number }> {
  const lines: InvoiceLine[] = [];
  let totalRefund = 0;
  for (const t of ctx.activeTickets) {
    const amt = Number(t.price_minor);
    totalRefund += amt;
    lines.push({
      kind: 'ticket', raceName: ctx.raceName, venueName: ctx.venueName, standName: standDisplayName(t.stand_code),
      raceDate: ctx.onDate, seatLabels: t.stand_kind === 'reserved' ? [`${t.row}${Number(t.number)}`] : [],
      unitMinor: -amt, quantity: 1, totalMinor: -amt,
    });
    if (t.status === 'used') {
      await tdb.update(tickets).set({
        status: 'cancelled',
        cancelledAt: ctx.now,
        usedAt: t.used_at ? new Date(t.used_at) : ctx.now,
      }).where(eq(tickets.id, Number(t.id)));
    } else {
      await tdb.update(tickets).set({ status: 'cancelled', cancelledAt: ctx.now }).where(eq(tickets.id, Number(t.id)));
    }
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
  if ('skipped' in ctx) return { refundId: ctx.refundId, refundMinor: 0, skipped: true };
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

export async function dispatchRefundToGateway(
  db: Db, gateways: PaymentGatewayRegistry, input: { refundId: number; attempt?: number },
): Promise<'sent' | 'succeeded' | 'failed' | 'skipped'> {
  const row = (await queryRows<{
    id: number; status: string; attempt: number; key: string; key_version: number;
    dispatch_count: number; amount_minor: number; currency: 'USD' | 'JPY';
    gateway: 'stripe' | 'simulator'; charge_ref: string | null; gateway_ref: string;
  }>(db, sql`
    SELECT r.id, r.status, r.attempt, r.key, r.key_version, r.dispatch_count, r.amount_minor,
      p.currency, p.gateway, p.charge_ref, p.gateway_ref
    FROM refunds r JOIN payments p ON p.id = r.payment_id WHERE r.id = ${input.refundId}
  `))[0];
  if (!row) throw new Error(`Refund ${input.refundId} not found`);
  if (row.status !== 'queued') return 'skipped';
  const dbAttempt = Number(row.attempt);
  if (input.attempt !== undefined && input.attempt !== dbAttempt) return 'skipped';
  const gateway = getGateway(gateways, row.gateway);
  if (!gateway) throw new Error(`Gateway "${row.gateway}" unavailable to send refund`);

  const bumped = (await queryRows<{ dispatch_count: number }>(db, sql`
    UPDATE refunds SET dispatch_count = dispatch_count + 1
    WHERE id = ${Number(row.id)} AND status = 'queued' AND attempt = ${dbAttempt}
    RETURNING dispatch_count
  `))[0];
  if (!bumped) return 'skipped';

  const refundKey = formatRefundIdempotencyKey(row.key, Number(row.key_version));
  const chargeRef = row.charge_ref ?? row.gateway_ref;
  const existing = Number(bumped.dispatch_count) > 1 && gateway.findRefundByKey
    ? await gateway.findRefundByKey({ chargeRef, key: refundKey })
    : null;
  const res = existing ?? (await gateway.refund({
    chargeRef, amountMinor: Number(row.amount_minor), currency: row.currency, key: refundKey,
  }));
  await db.execute(sql`
    UPDATE refunds
    SET status = ${res.status}::refund_status,
        gateway_ref = ${res.ref},
        failure_confirmed = ${res.status === 'failed'},
        succeeded_at = CASE
          WHEN ${res.status} = 'succeeded' THEN COALESCE(succeeded_at, clock_timestamp())
          ELSE succeeded_at
        END,
        last_failed_at = CASE
          WHEN ${res.status} = 'failed' THEN clock_timestamp()
          ELSE last_failed_at
        END
    WHERE id = ${Number(row.id)} AND status = 'queued' AND attempt = ${dbAttempt}
  `);
  return res.status;
}

export async function applyRefundWebhookEvent(db: Db, event: RefundWebhookEvent): Promise<'UPDATED' | 'DUPLICATE' | 'UNKNOWN'> {
  return db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    const inserted = await tdb.insert(paymentEvents)
      .values({ gateway: event.gateway, eventId: event.eventId, type: `refund.${event.status}` })
      .onConflictDoNothing().returning({ eventId: paymentEvents.eventId });
    if (inserted.length === 0) return 'DUPLICATE';
    const target = (await queryRows<{ id: number; status: string; is_current: boolean }>(tdb, sql`
      SELECT r.id, r.status, COALESCE(r.gateway_ref = ${event.gatewayRef}, false) AS is_current
      FROM refunds r JOIN payments p ON p.id = r.payment_id
      WHERE p.gateway = ${event.gateway}::payment_gateway
        AND (r.gateway_ref = ${event.gatewayRef} OR ${event.gatewayRef} = ANY(r.previous_gateway_refs))
      FOR UPDATE OF r
    `))[0];
    if (!target) {
      await tdb.execute(sql`DELETE FROM payment_events WHERE gateway = ${event.gateway}::payment_gateway AND event_id = ${event.eventId}`);
      return 'UNKNOWN';
    }
    if (!target.is_current) return 'DUPLICATE';
    if (target.status === 'failed') return 'DUPLICATE';
    if (target.status === 'succeeded' && event.status === 'succeeded') return 'DUPLICATE';
    const cleanReason = event.reason && event.reason.trim().length > 0 ? sanitizeErrorMessage(event.reason) : '';
    const timestampSet =
      event.status === 'succeeded'
        ? { succeededAt: sql`COALESCE(${refunds.succeededAt}, clock_timestamp())` }
        : { lastFailedAt: sql`clock_timestamp()`, succeededAt: null };
    await tdb.update(refunds).set({
      status: event.status,
      failureConfirmed: event.status === 'failed',
      ...timestampSet,
      ...(cleanReason ? { note: sql`COALESCE(${refunds.note}, '') || ${` [gateway: ${cleanReason}]`}` } : {}),
    }).where(eq(refunds.id, Number(target.id)));
    return 'UPDATED';
  });
}
