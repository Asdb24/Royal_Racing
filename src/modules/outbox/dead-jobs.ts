import { isPgId } from '@/db/int4';
import { and, desc, eq, gte, isNull, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { outbox } from '@/db/schema';
import { lockAndVerifyActor, requireActor } from '@/modules/access';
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
  | 'LOOKUP_UNAVAILABLE'
  | 'MISSING_SEALED_TOKEN';

export type RetryDeadJobResult =
  | { ok: true; value: { id: number; kind: OutboxKind } }
  | { ok: false; error: RetryDeadJobError };

export interface RetryDeadJobHooks {
  /** Runs in the transaction that changed the job, also when its refund turned out to be paid. */
  onChangeTx?: (tdb: Db, change: { kind: OutboxKind; status: 'queued' | 'done' }) => Promise<void>;
}

export interface DeadJobsPageResult {
  items: DeadOutboxJob[];
  total: number;
  page: number;
  pages: number;
}

const DEFAULT_DEAD_JOBS_PAGE_SIZE = 20;

function isDead(demoOnly: boolean) {
  return and(
    isNull(outbox.doneAt),
    gte(outbox.attempts, OUTBOX_MAX_ATTEMPTS),
    demoOnly
      ? sql`(EXISTS (
          SELECT 1 FROM orders o
          LEFT JOIN refunds r ON r.order_id = o.id
          LEFT JOIN payments p ON p.order_id = o.id
          LEFT JOIN tickets t ON t.order_id = o.id
          LEFT JOIN ticket_transfers tt ON tt.ticket_id = t.id
          WHERE o.is_demo AND (
            o.id::text = ${outbox.payload}->>'orderId'
            OR r.id::text = ${outbox.payload}->>'refundId'
            OR p.id::text = ${outbox.payload}->>'paymentId'
            OR t.id::text = ${outbox.payload}->>'ticketId'
            OR tt.id::text = ${outbox.payload}->>'transferId'
          )
        ) OR (
          ${outbox.kind} IN ('waitlist_offer_mail', 'waitlist_skipped_mail', 'waitlist_cancelled_mail')
          AND EXISTS (
            SELECT 1 FROM waitlist_entries we
            WHERE we.is_demo AND we.id::text = ${outbox.payload}->>'entryId'
          )
        ) OR (
          ${outbox.kind} IN ('ballot_won_mail', 'ballot_lost_mail', 'ballot_expired_mail')
          AND EXISTS (
            SELECT 1 FROM lottery_entries le
            WHERE le.is_demo = true AND le.id::text = ${outbox.payload}->>'entryId'
          )
        ) OR (
          ${outbox.kind} = 'resale_sold_mail'
          AND EXISTS (
            SELECT 1 FROM resale_listings rl
            WHERE rl.is_demo AND rl.id::text = ${outbox.payload}->>'listingId'
          )
        ) OR (
          ${outbox.kind} = 'advance_waitlist'
          AND (${outbox.payload}->>'isDemo') = 'true'
        ) OR (
          ${outbox.kind} = 'dispatch_race_alerts'
          AND (${outbox.payload}->>'actorIsDemo') = 'true'
        ) OR (
          ${outbox.kind} = 'race_alert_mail'
          AND (
            EXISTS (
              SELECT 1 FROM users u
              WHERE u.id = ${outbox.payload}->>'userId' AND u.is_demo = true
            ) OR (
              NOT EXISTS (SELECT 1 FROM users u WHERE u.id = ${outbox.payload}->>'userId')
              AND (${outbox.payload}->>'actorIsDemo') = 'true'
            )
          )
        ))`
      : undefined,
  );
}

function deadJobsSelect(db: Db, demoOnly = false) {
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
    .where(isDead(demoOnly))
    .orderBy(desc(outbox.createdAt), desc(outbox.id));
}

export async function listDeadJobs(db: Db): Promise<DeadOutboxJob[]> {
  return deadJobsSelect(db);
}

export async function countDeadJobs(db: Db, demoOnly = false): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(outbox)
    .where(isDead(demoOnly));
  return Number(row?.total ?? 0);
}

export async function listDeadJobsPage(
  db: Db,
  opts: { page?: number; pageSize?: number; demoOnly?: boolean } = {},
): Promise<DeadJobsPageResult> {
  const pageSize = Math.max(1, Math.min(Math.trunc(opts.pageSize ?? DEFAULT_DEAD_JOBS_PAGE_SIZE), 100));
  const total = await countDeadJobs(db, opts.demoOnly === true);
  if (total === 0) {
    return { items: [], total: 0, page: 1, pages: 1 };
  }
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const rawPage = opts.page ?? 1;
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? Math.min(rawPage, pages) : 1;
  const items = await deadJobsSelect(db, opts.demoOnly === true)
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { items, total, page, pages };
}

export async function retryDeadJob(
  db: Db,
  actor: Viewer | null,
  jobId: number,
  gateways?: RefundLookupRegistry,
  hooks?: RetryDeadJobHooks,
): Promise<RetryDeadJobResult> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;
  if (!isPgId(jobId)) {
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
    if (row.kind === 'transfer_invite_mail' && !row.payload.sealedToken) {
      return { ok: false as const, error: 'MISSING_SEALED_TOKEN' as const };
    }
    if (row.kind === 'send_refund') {
      const outcome = await reconcileLockedDeadRefund(tdb, jobId, row.payload, checked);
      if (outcome === 'REFUND_ALREADY_SUCCEEDED' || outcome === 'REFUND_STILL_PENDING') {
        await hooks?.onChangeTx?.(tdb, { kind: row.kind, status: 'done' });
      }
      if (outcome !== 'OK') return { ok: false as const, error: outcome };
    }
    await tdb
      .update(outbox)
      .set({ attempts: 0, nextAttemptAt: sql`clock_timestamp()`, lockedUntil: null, lastError: null })
      .where(eq(outbox.id, jobId));
    await hooks?.onChangeTx?.(tdb, { kind: row.kind, status: 'queued' });
    return { ok: true as const, value: { id: Number(row.id), kind: row.kind } };
  });
}
