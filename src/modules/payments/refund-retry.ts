import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { lockAndVerifyActor, requireActor } from '@/modules/access';
import type { Viewer } from '@/modules/identity';
import { archivedGatewayRefs, enqueue, refundTimesFor } from '@/modules/outbox';
import { getGateway, type PaymentGatewayRegistry } from './gateways';
import { inspectRefundOnGateway, type RefundGatewayCheckResult } from './refund-gateway-check';
import { formatRefundIdempotencyKey } from './refunds-ops';

const MAX_PG_INT4 = 2_147_483_647;

export type RetryFailedRefundError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'NOT_FAILED'
  | 'REFUND_ALREADY_SUCCEEDED'
  | 'REFUND_STILL_PENDING'
  | 'LOOKUP_UNAVAILABLE';

export type RetryFailedRefundResult =
  | { ok: true; value: { attempt: number; idempotencyKey: string } }
  | { ok: false; error: RetryFailedRefundError };

export interface RefundRetryChange {
  status: 'queued' | 'sent' | 'succeeded';
  attempt: number;
}

export interface RetryFailedRefundHooks {
  /** Runs in the transaction that changed the refund, also when the gateway had already paid it. */
  onChangeTx?: (tdb: Db, change: RefundRetryChange) => Promise<void>;
}

interface RefundLookupRow {
  id: number;
  status: string;
  attempt: number;
  key: string;
  key_version: number;
  gateway_ref: string | null;
  gateway: 'stripe' | 'simulator';
  charge_ref: string | null;
  payment_gateway_ref: string;
}

async function loadRefundForCheck(db: Db, refundId: number): Promise<RefundLookupRow | null> {
  const rows = await queryRows<RefundLookupRow>(
    db,
    sql`
      SELECT r.id, r.status, r.attempt, r.key, r.key_version, r.gateway_ref,
             p.gateway, p.charge_ref, p.gateway_ref AS payment_gateway_ref
      FROM refunds r JOIN payments p ON p.id = r.payment_id
      WHERE r.id = ${refundId}
    `,
  );
  return rows[0] ?? null;
}

async function closeOpenRefundOutbox(tdb: Db, refundId: number): Promise<void> {
  await tdb.execute(sql`
    UPDATE outbox SET done_at = clock_timestamp(), locked_until = NULL
    WHERE kind = 'send_refund' AND done_at IS NULL AND payload->>'refundId' = ${String(refundId)}
  `);
}

async function settleRemoteFoundTx(
  tdb: Db,
  refundId: number,
  remote: Extract<RefundGatewayCheckResult, { state: 'found' }>['result'],
): Promise<RetryFailedRefundResult> {
  const targetStatus = remote.status === 'succeeded' ? 'succeeded' : 'sent';
  await tdb.execute(sql`
    UPDATE refunds
    SET status = ${targetStatus}::refund_status,
        failure_confirmed = false,
        ${refundTimesFor(targetStatus)},
        previous_gateway_refs = CASE
          WHEN gateway_ref IS NULL OR gateway_ref = ${remote.ref} THEN previous_gateway_refs
          WHEN gateway_ref = ANY(previous_gateway_refs) THEN previous_gateway_refs
          ELSE array_append(previous_gateway_refs, gateway_ref)
        END,
        gateway_ref = ${remote.ref}
    WHERE id = ${refundId}
  `);
  await closeOpenRefundOutbox(tdb, refundId);
  return {
    ok: false,
    error: remote.status === 'succeeded' ? 'REFUND_ALREADY_SUCCEEDED' : 'REFUND_STILL_PENDING',
  };
}

async function queueRetryAfterCheckTx(
  tdb: Db,
  locked: { id: number; attempt: number; key: string; key_version: number },
  failedRef: string | null,
): Promise<RetryFailedRefundResult> {
  const rotateKey = failedRef !== null;
  const nextAttempt = Number(locked.attempt) + 1;
  const nextKeyVersion = rotateKey ? Number(locked.key_version) + 1 : Number(locked.key_version);
  await tdb.execute(sql`
    UPDATE refunds
    SET status = 'queued',
        attempt = ${nextAttempt},
        key_version = ${nextKeyVersion},
        dispatch_count = ${rotateKey ? sql`0` : sql`dispatch_count`},
        failure_confirmed = false,
        previous_gateway_refs = ${archivedGatewayRefs(failedRef)},
        gateway_ref = NULL
    WHERE id = ${locked.id}
  `);
  await closeOpenRefundOutbox(tdb, locked.id);
  await enqueue(tdb, {
    kind: 'send_refund',
    payload: { refundId: locked.id, attempt: nextAttempt },
    dedupeKey: `send_refund:${locked.id}:${nextAttempt}`,
  });
  return {
    ok: true,
    value: { attempt: nextAttempt, idempotencyKey: formatRefundIdempotencyKey(locked.key, nextKeyVersion) },
  };
}

export async function retryFailedRefund(
  db: Db,
  actor: Viewer | null,
  refundId: number,
  gateways: PaymentGatewayRegistry,
  hooks?: RetryFailedRefundHooks,
): Promise<RetryFailedRefundResult> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;
  if (!Number.isInteger(refundId) || refundId <= 0 || refundId > MAX_PG_INT4) {
    return { ok: false, error: 'NOT_FOUND' };
  }
  const snap = await loadRefundForCheck(db, refundId);
  if (!snap) return { ok: false, error: 'NOT_FOUND' };
  if (snap.status !== 'failed') return { ok: false, error: 'NOT_FAILED' };
  const gateway = getGateway(gateways, snap.gateway);
  if (!gateway) return { ok: false, error: 'LOOKUP_UNAVAILABLE' };

  const remote = await inspectRefundOnGateway(gateway, {
    gatewayRef: snap.gateway_ref,
    chargeRef: snap.charge_ref ?? snap.payment_gateway_ref,
    key: formatRefundIdempotencyKey(snap.key, Number(snap.key_version)),
  });
  if (remote.state === 'lookup_unavailable') return { ok: false, error: 'LOOKUP_UNAVAILABLE' };

  return db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    const txAuth = await lockAndVerifyActor(tdb, actor, 'admin');
    if (!txAuth.ok) return txAuth;
    // Canonical lock order between outbox and refunds: outbox -> refunds
    await tdb.execute(sql`
      SELECT id FROM outbox
      WHERE kind = 'send_refund' AND done_at IS NULL AND payload->>'refundId' = ${String(refundId)}
      ORDER BY id FOR UPDATE
    `);
    const row = (await queryRows<{
      id: number; status: string; attempt: number; key: string;
      key_version: number; gateway_ref: string | null;
    }>(
      tdb,
      sql`SELECT id, status, attempt, key, key_version, gateway_ref FROM refunds WHERE id = ${refundId} FOR UPDATE`,
    ))[0];
    if (!row) return { ok: false as const, error: 'NOT_FOUND' as const };
    if (row.status !== 'failed') return { ok: false as const, error: 'NOT_FAILED' as const };
    if (row.gateway_ref !== snap.gateway_ref || Number(row.key_version) !== Number(snap.key_version)) {
      return { ok: false as const, error: 'LOOKUP_UNAVAILABLE' as const };
    }
    if (remote.state === 'found' && remote.result.status !== 'failed') {
      const settled = await settleRemoteFoundTx(tdb, Number(row.id), remote.result);
      await hooks?.onChangeTx?.(tdb, { status: remote.result.status, attempt: Number(row.attempt) });
      return settled;
    }
    const queued = await queueRetryAfterCheckTx(tdb, row, remote.state === 'found' ? remote.result.ref : null);
    if (queued.ok) await hooks?.onChangeTx?.(tdb, { status: 'queued', attempt: queued.value.attempt });
    return queued;
  });
}
