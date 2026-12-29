import { and, desc, eq, gte, isNull, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { outbox } from '@/db/schema';
import { lockAndVerifyActor, requireActor } from '@/modules/admin';
import type { Viewer } from '@/modules/identity';
import {
  prepareDeadRefundCheck,
  reconcileLockedDeadRefund,
  type RefundLookupGateway,
  type RefundLookupGatewayResult,
  type RefundLookupRegistry,
} from './dead-job-refund';
import { OUTBOX_MAX_ATTEMPTS } from './run';
import type { OutboxKind } from './types';

export type {
  RefundLookupGateway,
  RefundLookupGatewayResult,
  RefundLookupRegistry,
};

const MAX_PG_INT4 = 2_147_483_647;

export interface DeadOutboxJob {
  id: number;
  kind: OutboxKind;
  payload: Record<string, unknown>;
  dedupeKey: string;
  attempts: number;
  lastError: string | null;
  nextAttemptAt: Date;
  createdAt: Date;
}

export type RetryDeadJobError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'NOT_DEAD'
  | 'REFUND_ALREADY_SUCCEEDED'
  | 'REFUND_STILL_PENDING'
  | 'LOOKUP_UNAVAILABLE';

export type RetryDeadJobResult =
  | { ok: true; value: { id: number; kind: OutboxKind } }
  | { ok: false; error: RetryDeadJobError };

export async function listDeadJobs(db: Db): Promise<DeadOutboxJob[]> {
  return db
    .select({
      id: outbox.id, kind: outbox.kind, payload: outbox.payload, dedupeKey: outbox.dedupeKey,
      attempts: outbox.attempts, lastError: outbox.lastError, nextAttemptAt: outbox.nextAttemptAt, createdAt: outbox.createdAt,
    })
    .from(outbox)
    .where(and(isNull(outbox.doneAt), gte(outbox.attempts, OUTBOX_MAX_ATTEMPTS)))
    .orderBy(desc(outbox.createdAt), desc(outbox.id));
}

export async function retryDeadJob(
  db: Db,
  actor: Viewer | null,
  jobId: number,
  gateways?: RefundLookupRegistry,
): Promise<RetryDeadJobResult> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;
  if (!Number.isInteger(jobId) || jobId <= 0 || jobId > MAX_PG_INT4) {
    return { ok: false, error: 'NOT_FOUND' };
  }
  const checked = await prepareDeadRefundCheck(db, jobId, gateways);
  if (checked && checked.remote.state === 'lookup_unavailable') {
    return { ok: false, error: 'LOOKUP_UNAVAILABLE' };
  }
  return db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    const txAuth = await lockAndVerifyActor(tdb, actor, 'admin');
    if (!txAuth.ok) return txAuth;
    // Canonical lock order between outbox and refunds: outbox -> refunds
    const row = (await queryRows<{
      id: number; kind: OutboxKind; payload: Record<string, unknown>;
      attempts: number; done_at: Date | string | null;
    }>(tdb, sql`SELECT id, kind, payload, attempts, done_at FROM outbox WHERE id = ${jobId} FOR UPDATE`))[0];
    if (!row) return { ok: false as const, error: 'NOT_FOUND' as const };
    if (row.done_at !== null || Number(row.attempts) < OUTBOX_MAX_ATTEMPTS) {
      return { ok: false as const, error: 'NOT_DEAD' as const };
    }
    if (row.kind === 'send_refund') {
      const outcome = await reconcileLockedDeadRefund(tdb, jobId, row.payload, checked);
      if (outcome !== 'OK') return { ok: false as const, error: outcome };
    }
    await tdb
      .update(outbox)
      .set({ attempts: 0, nextAttemptAt: sql`clock_timestamp()`, lockedUntil: null, lastError: null })
      .where(eq(outbox.id, jobId));
    return { ok: true as const, value: { id: Number(row.id), kind: row.kind } };
  });
}
