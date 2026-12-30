import { inArray } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { orders, refunds } from '@/db/schema';
import { requireActor } from '@/modules/access';
import { checkDemoAdminAction } from '@/modules/demo';
import type { Result, Viewer } from '@/modules/identity';
import {
  listDeadJobsPage,
  retryDeadJob,
  type DeadOutboxJob,
  type OutboxKind,
} from '@/modules/outbox';
import {
  findFailedRefundPage,
  listFailedRefundsPage,
  retryFailedRefund,
  type FailedRefundView,
  type PaymentGatewayRegistry,
} from '@/modules/payments';
import { recordAudit } from '../audit';
import { isDemoJob, isDemoRefund } from './demo-targets';
import type { AdminRecoveryError } from './types';

export interface RecoveryPageMeta {
  page: number;
  pages: number;
  total: number;
}

export interface AdminRecoveryData {
  failedRefunds: FailedRefundView[];
  deadJobs: DeadOutboxJob[];
  failedRefundsPage: RecoveryPageMeta;
  deadJobsPage: RecoveryPageMeta;
  highlightedRefundId?: number | null;
  deadJobOrderCodes?: Record<number, string>;
}

function toPositiveInt4(value: unknown): number | null {
  if (typeof value === 'number') {
    return isPgId(value) ? value : null;
  }
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const num = Number(value);
    return isPgId(num) ? num : null;
  }
  return null;
}

async function resolveDeadJobOrderCodes(
  db: Db,
  deadJobs: readonly DeadOutboxJob[],
): Promise<Record<number, string>> {
  const jobOrderId = new Map<number, number>();
  const jobRefundId = new Map<number, number>();
  for (const job of deadJobs) {
    if (!job.payload || typeof job.payload !== 'object') continue;
    const orderId = toPositiveInt4(job.payload.orderId);
    if (orderId !== null) {
      jobOrderId.set(job.id, orderId);
      continue;
    }
    const refundId = toPositiveInt4(job.payload.refundId);
    if (refundId !== null) jobRefundId.set(job.id, refundId);
  }
  const refundIds = [...new Set(jobRefundId.values())];
  if (refundIds.length > 0) {
    const refRows = await db
      .select({ id: refunds.id, orderId: refunds.orderId })
      .from(refunds)
      .where(inArray(refunds.id, refundIds));
    const orderByRefundId = new Map(refRows.map((r) => [r.id, r.orderId]));
    for (const [jobId, refId] of jobRefundId.entries()) {
      const oid = orderByRefundId.get(refId);
      if (oid !== undefined) jobOrderId.set(jobId, oid);
    }
  }
  const orderIds = [...new Set(jobOrderId.values())];
  if (orderIds.length === 0) return {};
  const ordRows = await db
    .select({ id: orders.id, code: orders.code })
    .from(orders)
    .where(inArray(orders.id, orderIds));
  const codeByOrderId = new Map(ordRows.map((o) => [o.id, o.code]));
  const out: Record<number, string> = {};
  for (const [jobId, orderId] of jobOrderId.entries()) {
    const code = codeByOrderId.get(orderId);
    if (code) out[jobId] = code;
  }
  return out;
}

export interface AdminRecoveryQueryOptions {
  refundPage?: number;
  refundId?: number;
  jobPage?: number;
  pageSize?: number;
}

export async function getAdminRecoveryData(
  db: Db,
  actor: Viewer | null,
  opts: AdminRecoveryQueryOptions = {},
): Promise<Result<AdminRecoveryData, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  const demoOnly = auth.value.isDemo === true;

  let refundPage = opts.refundPage;
  let highlightedRefundId: number | null = null;
  if (opts.refundId !== undefined && Number.isInteger(opts.refundId) && opts.refundId > 0) {
    const foundPage = await findFailedRefundPage(db, opts.refundId, opts.pageSize, demoOnly);
    if (foundPage !== null) {
      highlightedRefundId = opts.refundId;
      if (refundPage === undefined) refundPage = foundPage;
    }
  }

  const [refundsRes, jobsRes] = await Promise.all([
    listFailedRefundsPage(db, { page: refundPage, pageSize: opts.pageSize, demoOnly }),
    listDeadJobsPage(db, { page: opts.jobPage, pageSize: opts.pageSize, demoOnly }),
  ]);
  const deadJobOrderCodes = await resolveDeadJobOrderCodes(db, jobsRes.items);
  return {
    ok: true,
    value: {
      failedRefunds: refundsRes.items,
      deadJobs: jobsRes.items,
      failedRefundsPage: { page: refundsRes.page, pages: refundsRes.pages, total: refundsRes.total },
      deadJobsPage: { page: jobsRes.page, pages: jobsRes.pages, total: jobsRes.total },
      highlightedRefundId,
      deadJobOrderCodes,
    },
  };
}

export async function adminRetryFailedRefund(
  db: Db,
  actor: Viewer | null,
  refundId: number,
  gateways: PaymentGatewayRegistry,
): Promise<Result<{ refundId: number; attempt: number }, AdminRecoveryError>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  if (auth.value.isDemo === true) {
    const targetIsDemo = await isDemoRefund(db, refundId);
    if (checkDemoAdminAction(auth.value, 'retryFailedRefundAction', { targetIsDemo }) !== 'ALLOW') {
      return { ok: false, error: 'DEMO_READ_ONLY' };
    }
  }

  const res = await retryFailedRefund(db, actor, refundId, gateways, {
    onChangeTx: (tdb, change) =>
      recordAudit(tdb, {
        actorId: actor?.id ?? null,
        action: 'refund.retry',
        entity: 'refund',
        entityId: String(refundId),
        before: { status: 'failed' },
        after: { ...change },
      }),
  });
  if (!res.ok) return res;
  return { ok: true, value: { refundId, attempt: res.value.attempt } };
}

export async function adminRetryDeadJob(
  db: Db,
  actor: Viewer | null,
  jobId: number,
  gateways: PaymentGatewayRegistry,
): Promise<Result<{ id: number; kind: OutboxKind }, AdminRecoveryError>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  if (auth.value.isDemo === true) {
    const targetIsDemo = await isDemoJob(db, jobId);
    if (checkDemoAdminAction(auth.value, 'retryDeadJobAction', { targetIsDemo }) !== 'ALLOW') {
      return { ok: false, error: 'DEMO_READ_ONLY' };
    }
  }

  return retryDeadJob(db, actor, jobId, gateways, {
    onChangeTx: (tdb, change) =>
      recordAudit(tdb, {
        actorId: actor?.id ?? null,
        action: 'outbox.retry',
        entity: 'outbox',
        entityId: String(jobId),
        before: { status: 'dead' },
        after: { ...change },
      }),
  });
}
