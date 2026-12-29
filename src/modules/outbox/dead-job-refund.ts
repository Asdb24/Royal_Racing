import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { outbox } from '@/db/schema';
import { archivedGatewayRefs, refundTimesFor } from './refund-refs';
import { sanitizeErrorMessage } from './sanitize-error';
import { OUTBOX_MAX_ATTEMPTS } from './run';
import type { OutboxKind } from './types';

const MAX_PG_INT4 = 2_147_483_647;

export interface RefundLookupGatewayResult {
  ref: string;
  status: 'sent' | 'succeeded' | 'failed';
}

export interface RefundLookupGateway {
  getRefund?(ref: string): Promise<RefundLookupGatewayResult | null>;
  findRefundByKey?(input: { chargeRef: string; key: string }): Promise<RefundLookupGatewayResult | null>;
}

export interface RefundLookupRegistry {
  simulator?: RefundLookupGateway;
  stripe?: RefundLookupGateway;
}

export type RemoteRefundCheck =
  | { state: 'found'; result: RefundLookupGatewayResult }
  | { state: 'not_found' }
  | { state: 'lookup_unavailable' };

export interface RefundSnapshot {
  id: number; status: string; attempt: number; key: string; key_version: number;
  gateway_ref: string | null; gateway: 'stripe' | 'simulator';
  charge_ref: string | null; payment_gateway_ref: string;
}

const formatRefundKey = (key: string, keyVersion: number) =>
  keyVersion <= 1 ? key : `${key}:retry:${keyVersion}`;

async function lookUpRemoteRefund(
  snap: RefundSnapshot,
  gateways: RefundLookupRegistry | undefined,
): Promise<RemoteRefundCheck> {
  const gateway = gateways?.[snap.gateway];
  if (!gateway) return { state: 'lookup_unavailable' };
  let checked = false;
  if (snap.gateway_ref && gateway.getRefund) {
    checked = true;
    const byRef = await gateway.getRefund(snap.gateway_ref);
    if (byRef) return { state: 'found', result: byRef };
  }
  if (gateway.findRefundByKey) {
    checked = true;
    const byKey = await gateway.findRefundByKey({
      chargeRef: snap.charge_ref ?? snap.payment_gateway_ref,
      key: formatRefundKey(snap.key, Number(snap.key_version)),
    });
    if (byKey) return { state: 'found', result: byKey };
  }
  return checked ? { state: 'not_found' } : { state: 'lookup_unavailable' };
}

/** A gateway that does not answer says nothing about the refund, so nothing may be sent again yet. */
async function checkRemoteRefund(...args: Parameters<typeof lookUpRemoteRefund>): Promise<RemoteRefundCheck> {
  try {
    return await lookUpRemoteRefund(...args);
  } catch (err) {
    console.error('Refund lookup failed:', sanitizeErrorMessage(err, []));
    return { state: 'lookup_unavailable' };
  }
}

export async function prepareDeadRefundCheck(
  db: Db,
  jobId: number,
  gateways: RefundLookupRegistry | undefined,
): Promise<{ snap: RefundSnapshot; remote: RemoteRefundCheck } | null> {
  const [job] = await queryRows<{ kind: OutboxKind; payload: Record<string, unknown>; attempts: number; done_at: Date | string | null }>(
    db, sql`SELECT kind, payload, attempts, done_at FROM outbox WHERE id = ${jobId}`,
  );
  if (!job || job.kind !== 'send_refund' || job.done_at !== null || Number(job.attempts) < OUTBOX_MAX_ATTEMPTS) return null;
  const refundId = Number(job.payload.refundId);
  if (!Number.isInteger(refundId) || refundId <= 0 || refundId > MAX_PG_INT4) return null;
  const [snap] = await queryRows<RefundSnapshot>(db, sql`
    SELECT r.id, r.status, r.attempt, r.key, r.key_version, r.gateway_ref,
           p.gateway, p.charge_ref, p.gateway_ref AS payment_gateway_ref
    FROM refunds r JOIN payments p ON p.id = r.payment_id WHERE r.id = ${refundId}
  `);
  if (!snap || snap.status !== 'failed') return null;
  const jobAttempt = typeof job.payload.attempt === 'number' ? job.payload.attempt : undefined;
  if (jobAttempt !== undefined && Number(snap.attempt) !== jobAttempt) return null;
  return { snap, remote: await checkRemoteRefund(snap, gateways) };
}

async function applyRemoteToRefundTx(
  tdb: Db,
  jobId: number,
  refundId: number,
  remote: RemoteRefundCheck,
): Promise<'REQUEUED' | 'ALREADY_SUCCEEDED' | 'STILL_PENDING' | 'LOOKUP_UNAVAILABLE'> {
  if (remote.state === 'lookup_unavailable') return 'LOOKUP_UNAVAILABLE';
  if (remote.state === 'found' && remote.result.status !== 'failed') {
    const status = remote.result.status === 'succeeded' ? 'succeeded' : 'sent';
    await tdb.execute(sql`
      UPDATE refunds
      SET status = ${status}::refund_status, failure_confirmed = false, ${refundTimesFor(status)},
          previous_gateway_refs = CASE
            WHEN gateway_ref IS NULL OR gateway_ref = ${remote.result.ref} THEN previous_gateway_refs
            WHEN gateway_ref = ANY(previous_gateway_refs) THEN previous_gateway_refs
            ELSE array_append(previous_gateway_refs, gateway_ref)
          END,
          gateway_ref = ${remote.result.ref}
      WHERE id = ${refundId}
    `);
    await tdb.update(outbox).set({ doneAt: sql`clock_timestamp()`, lockedUntil: null }).where(eq(outbox.id, jobId));
    return status === 'succeeded' ? 'ALREADY_SUCCEEDED' : 'STILL_PENDING';
  }
  const failedRef = remote.state === 'found' ? remote.result.ref : null;
  const rotate = failedRef !== null;
  await tdb.execute(sql`
    UPDATE refunds
    SET status = 'queued',
        key_version = ${rotate ? sql`key_version + 1` : sql`key_version`},
        dispatch_count = ${rotate ? sql`0` : sql`dispatch_count`},
        failure_confirmed = false,
        previous_gateway_refs = ${archivedGatewayRefs(failedRef)},
        gateway_ref = NULL
    WHERE id = ${refundId}
  `);
  return 'REQUEUED';
}

export async function reconcileLockedDeadRefund(
  tdb: Db,
  jobId: number,
  payload: Record<string, unknown>,
  checked: { snap: RefundSnapshot; remote: RemoteRefundCheck } | null,
): Promise<'OK' | 'NOT_DEAD' | 'REFUND_ALREADY_SUCCEEDED' | 'REFUND_STILL_PENDING' | 'LOOKUP_UNAVAILABLE'> {
  const refundId = Number(payload.refundId);
  if (!Number.isInteger(refundId) || refundId <= 0 || refundId > MAX_PG_INT4) return 'OK';
  const jobAttempt = typeof payload.attempt === 'number' ? payload.attempt : undefined;
  const refundRow = (await queryRows<{ id: number; status: string; attempt: number; gateway_ref: string | null; key_version: number }>(
    tdb, sql`SELECT id, status, attempt, gateway_ref, key_version FROM refunds WHERE id = ${refundId} FOR UPDATE`,
  ))[0];
  if (!refundRow) return 'OK';
  if (refundRow.status !== 'failed') return 'NOT_DEAD';
  if (jobAttempt !== undefined && Number(refundRow.attempt) !== jobAttempt) return 'NOT_DEAD';
  if (!checked || checked.snap.gateway_ref !== refundRow.gateway_ref || Number(checked.snap.key_version) !== Number(refundRow.key_version)) {
    return 'LOOKUP_UNAVAILABLE';
  }
  const applied = await applyRemoteToRefundTx(tdb, jobId, refundId, checked.remote);
  if (applied === 'ALREADY_SUCCEEDED') return 'REFUND_ALREADY_SUCCEEDED';
  if (applied === 'STILL_PENDING') return 'REFUND_STILL_PENDING';
  if (applied === 'LOOKUP_UNAVAILABLE') return 'LOOKUP_UNAVAILABLE';
  return 'OK';
}
