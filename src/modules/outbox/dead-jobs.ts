import { and, desc, eq, gte, isNull, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { outbox } from '@/db/schema';
import { OUTBOX_MAX_ATTEMPTS } from './run';
import type { OutboxKind } from './types';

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

export type RetryDeadJobResult =
  | { ok: true; value: { id: number; kind: OutboxKind } }
  | { ok: false; error: 'NOT_FOUND' | 'NOT_DEAD' };

export interface DeadJobsPageResult {
  items: DeadOutboxJob[];
  total: number;
  page: number;
  pages: number;
}

const DEFAULT_DEAD_JOBS_PAGE_SIZE = 20;

function deadJobsSelect(db: Db) {
  return db
    .select({
      id: outbox.id,
      kind: outbox.kind,
      payload: outbox.payload,
      dedupeKey: outbox.dedupeKey,
      attempts: outbox.attempts,
      lastError: outbox.lastError,
      nextAttemptAt: outbox.nextAttemptAt,
      createdAt: outbox.createdAt,
    })
    .from(outbox)
    .where(and(isNull(outbox.doneAt), gte(outbox.attempts, OUTBOX_MAX_ATTEMPTS)))
    .orderBy(desc(outbox.createdAt), desc(outbox.id));
}

export async function listDeadJobs(db: Db): Promise<DeadOutboxJob[]> {
  return deadJobsSelect(db);
}

export async function listDeadJobsPage(
  db: Db,
  opts: { page?: number; pageSize?: number } = {},
): Promise<DeadJobsPageResult> {
  const pageSize = Math.max(1, Math.min(Math.trunc(opts.pageSize ?? DEFAULT_DEAD_JOBS_PAGE_SIZE), 100));
  const [countRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(outbox)
    .where(and(isNull(outbox.doneAt), gte(outbox.attempts, OUTBOX_MAX_ATTEMPTS)));
  const total = Number(countRow?.total ?? 0);
  if (total === 0) {
    return { items: [], total: 0, page: 1, pages: 1 };
  }
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const rawPage = opts.page ?? 1;
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? Math.min(rawPage, pages) : 1;
  const items = await deadJobsSelect(db)
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { items, total, page, pages };
}

async function requeueDeadRefund(
  tdb: Db,
  payload: Record<string, unknown>,
): Promise<boolean> {
  const refundId = Number(payload.refundId);
  if (!Number.isInteger(refundId) || refundId <= 0 || refundId > MAX_PG_INT4) return true;
  const jobAttempt = typeof payload.attempt === 'number' ? payload.attempt : undefined;
  const refundRow = (
    await queryRows<{
      id: number;
      status: string;
      attempt: number;
      failure_confirmed: boolean;
      gateway_ref: string | null;
    }>(
      tdb,
      sql`SELECT id, status, attempt, failure_confirmed, gateway_ref FROM refunds WHERE id = ${refundId} FOR UPDATE`,
    )
  )[0];
  if (!refundRow) return true;
  if (refundRow.status !== 'failed') return false;
  if (jobAttempt !== undefined && Number(refundRow.attempt) !== jobAttempt) return false;

  if (refundRow.failure_confirmed) {
    await tdb.execute(sql`
      UPDATE refunds
      SET status = 'queued',
          key_version = key_version + 1,
          dispatch_count = 0,
          failure_confirmed = false,
          previous_gateway_refs = CASE
            WHEN gateway_ref IS NULL THEN previous_gateway_refs
            WHEN gateway_ref = ANY(previous_gateway_refs) THEN previous_gateway_refs
            ELSE array_append(previous_gateway_refs, gateway_ref)
          END,
          gateway_ref = NULL
      WHERE id = ${refundId}
    `);
    return true;
  }

  await tdb.execute(sql`
    UPDATE refunds
    SET status = 'queued',
        failure_confirmed = false,
        previous_gateway_refs = CASE
          WHEN gateway_ref IS NULL THEN previous_gateway_refs
          WHEN gateway_ref = ANY(previous_gateway_refs) THEN previous_gateway_refs
          ELSE array_append(previous_gateway_refs, gateway_ref)
        END,
        gateway_ref = NULL
    WHERE id = ${refundId}
  `);
  return true;
}

export async function retryDeadJob(db: Db, jobId: number): Promise<RetryDeadJobResult> {
  if (!Number.isInteger(jobId) || jobId <= 0 || jobId > MAX_PG_INT4) {
    return { ok: false, error: 'NOT_FOUND' };
  }
  return db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    // Canonical lock order between outbox and refunds: outbox -> refunds
    const row = (
      await queryRows<{
        id: number;
        kind: OutboxKind;
        payload: Record<string, unknown>;
        attempts: number;
        done_at: Date | string | null;
      }>(tdb, sql`SELECT id, kind, payload, attempts, done_at FROM outbox WHERE id = ${jobId} FOR UPDATE`)
    )[0];
    if (!row) return { ok: false as const, error: 'NOT_FOUND' as const };
    if (row.done_at !== null || Number(row.attempts) < OUTBOX_MAX_ATTEMPTS) {
      return { ok: false as const, error: 'NOT_DEAD' as const };
    }
    if (row.kind === 'send_refund' && !(await requeueDeadRefund(tdb, row.payload))) {
      return { ok: false as const, error: 'NOT_DEAD' as const };
    }
    await tdb
      .update(outbox)
      .set({
        attempts: 0,
        nextAttemptAt: sql`clock_timestamp()`,
        lockedUntil: null,
        lastError: null,
      })
      .where(eq(outbox.id, jobId));
    return { ok: true as const, value: { id: Number(row.id), kind: row.kind } };
  });
}
