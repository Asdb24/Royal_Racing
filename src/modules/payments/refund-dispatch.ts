import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { paymentEvents, refunds } from '@/db/schema';
import { refundTimesFor, sanitizeErrorMessage } from '@/modules/outbox';
import type { RefundWebhookEvent } from './events';
import { getGateway, type PaymentGatewayRegistry } from './gateways';

export type RefundWebhookOutcome = 'UPDATED' | 'DUPLICATE' | 'DUPLICATE_DISBURSEMENT' | 'UNKNOWN';

export function formatRefundIdempotencyKey(key: string, keyVersion: number): string {
  return keyVersion <= 1 ? key : `${key}:retry:${keyVersion}`;
}

export async function dispatchRefundToGateway(
  db: Db,
  gateways: PaymentGatewayRegistry,
  input: { refundId: number; attempt?: number },
): Promise<'sent' | 'succeeded' | 'failed' | 'skipped'> {
  const row = (await queryRows<{
    id: number; status: string; attempt: number; key: string; key_version: number;
    dispatch_count: number; amount_minor: number; currency: 'USD' | 'JPY';
    gateway: 'stripe' | 'simulator'; charge_ref: string | null;
    payment_gateway_ref: string; refund_gateway_ref: string | null;
  }>(db, sql`
    SELECT r.id, r.status, r.attempt, r.key, r.key_version, r.dispatch_count, r.amount_minor,
      r.gateway_ref AS refund_gateway_ref, p.currency, p.gateway, p.charge_ref, p.gateway_ref AS payment_gateway_ref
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
  const chargeRef = row.charge_ref ?? row.payment_gateway_ref;
  const byRef = row.refund_gateway_ref && gateway.getRefund ? await gateway.getRefund(row.refund_gateway_ref) : null;
  const existing = byRef ?? (Number(bumped.dispatch_count) > 1 && gateway.findRefundByKey
    ? await gateway.findRefundByKey({ chargeRef, key: refundKey })
    : null);
  const res = existing ?? (await gateway.refund({
    chargeRef, amountMinor: Number(row.amount_minor), currency: row.currency, key: refundKey,
  }));
  const updated = await queryRows<{ id: number }>(db, sql`
    UPDATE refunds
    SET status = ${res.status}::refund_status, gateway_ref = ${res.ref}, failure_confirmed = ${res.status === 'failed'},
        ${refundTimesFor(res.status)}
    WHERE id = ${Number(row.id)} AND status = 'queued' AND attempt = ${dbAttempt}
    RETURNING id
  `);
  if (updated.length === 0) {
    // Another worker or late webhook changed this refund while gateway.refund() was in flight.
    // Archive res.ref so subsequent webhooks do not 503-loop, and alert on duplicate disbursement.
    const alertNote = res.status === 'succeeded'
      ? ` [RECONCILIATION_ALERT: duplicate succeeded gateway refund ${res.ref}]`
      : ` [late in-flight gateway ref: ${res.ref} (${res.status})]`;
    await db.execute(sql`
      UPDATE refunds
      SET previous_gateway_refs = CASE
            WHEN ${res.ref} = ANY(previous_gateway_refs) THEN previous_gateway_refs
            ELSE array_append(previous_gateway_refs, ${res.ref})
          END,
          note = COALESCE(note, '') || ${alertNote}
      WHERE id = ${Number(row.id)} AND gateway_ref IS DISTINCT FROM ${res.ref}
    `);
  }
  return res.status;
}

async function closeOpenSendRefundOutbox(tdb: Db, refundId: number): Promise<void> {
  await tdb.execute(sql`
    UPDATE outbox SET done_at = clock_timestamp(), locked_until = NULL
    WHERE kind = 'send_refund' AND done_at IS NULL AND payload->>'refundId' = ${String(refundId)}
  `);
}

async function applyLockedWebhookUpdate(
  tdb: Db,
  target: { id: number; status: string; is_current: boolean },
  event: RefundWebhookEvent,
): Promise<RefundWebhookOutcome> {
  const refundId = Number(target.id);
  const cleanReason = event.reason && event.reason.trim().length > 0 ? sanitizeErrorMessage(event.reason) : '';
  const reasonSuffix = cleanReason ? ` [gateway: ${cleanReason}]` : '';
  if (!target.is_current) {
    if (event.status === 'failed') return 'DUPLICATE';
    if (target.status === 'succeeded') {
      const alert = ` [RECONCILIATION_ALERT: duplicate succeeded gateway refund ${event.gatewayRef}]`;
      await tdb.update(refunds).set({ note: sql`COALESCE(${refunds.note}, '') || ${alert}` }).where(eq(refunds.id, refundId));
      return 'DUPLICATE_DISBURSEMENT';
    }
    await tdb.execute(sql`
      UPDATE refunds
      SET status = 'succeeded', failure_confirmed = false, ${refundTimesFor('succeeded')},
          previous_gateway_refs = CASE
            WHEN gateway_ref IS NULL THEN previous_gateway_refs
            WHEN gateway_ref = ANY(previous_gateway_refs) THEN previous_gateway_refs
            ELSE array_append(previous_gateway_refs, gateway_ref)
          END,
          gateway_ref = ${event.gatewayRef},
          note = COALESCE(note, '') || ${` [reconciled late succeeded ref: ${event.gatewayRef}]${reasonSuffix}`}
      WHERE id = ${refundId}
    `);
    await closeOpenSendRefundOutbox(tdb, refundId);
    return 'UPDATED';
  }
  if (target.status === event.status) return 'DUPLICATE';
  await tdb.execute(sql`
    UPDATE refunds
    SET status = ${event.status}::refund_status, failure_confirmed = ${event.status === 'failed'},
        ${refundTimesFor(event.status)},
        note = ${reasonSuffix ? sql`COALESCE(note, '') || ${reasonSuffix}` : sql`note`}
    WHERE id = ${refundId}
  `);
  if (event.status === 'succeeded') await closeOpenSendRefundOutbox(tdb, refundId);
  return 'UPDATED';
}

export async function applyRefundWebhookEvent(db: Db, event: RefundWebhookEvent): Promise<RefundWebhookOutcome> {
  return db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    const inserted = await tdb.insert(paymentEvents)
      .values({ gateway: event.gateway, eventId: event.eventId, type: `refund.${event.status}` })
      .onConflictDoNothing().returning({ eventId: paymentEvents.eventId });
    if (inserted.length === 0) return 'DUPLICATE';
    // Canonical lock order between outbox and refunds: find refundId unlocked -> lock outbox -> lock refunds
    const found = (await queryRows<{ id: number }>(tdb, sql`
      SELECT r.id FROM refunds r JOIN payments p ON p.id = r.payment_id
      WHERE p.gateway = ${event.gateway}::payment_gateway
        AND (r.gateway_ref = ${event.gatewayRef} OR ${event.gatewayRef} = ANY(r.previous_gateway_refs))
    `))[0];
    if (!found) {
      await tdb.execute(sql`DELETE FROM payment_events WHERE gateway = ${event.gateway}::payment_gateway AND event_id = ${event.eventId}`);
      return 'UNKNOWN';
    }
    const refundId = Number(found.id);
    await tdb.execute(sql`
      SELECT id FROM outbox
      WHERE kind = 'send_refund' AND done_at IS NULL AND payload->>'refundId' = ${String(refundId)}
      ORDER BY id FOR UPDATE
    `);
    const target = (await queryRows<{ id: number; status: string; is_current: boolean; is_known: boolean }>(tdb, sql`
      SELECT r.id, r.status,
             COALESCE(r.gateway_ref = ${event.gatewayRef}, false) AS is_current,
             (COALESCE(r.gateway_ref = ${event.gatewayRef}, false) OR ${event.gatewayRef} = ANY(r.previous_gateway_refs)) AS is_known
      FROM refunds r WHERE r.id = ${refundId} FOR UPDATE
    `))[0];
    if (!target || !target.is_known) {
      await tdb.execute(sql`DELETE FROM payment_events WHERE gateway = ${event.gateway}::payment_gateway AND event_id = ${event.eventId}`);
      return 'UNKNOWN';
    }
    return applyLockedWebhookUpdate(tdb, target, event);
  });
}
