import type { Db } from '@/db/client';
import { requireActor } from '@/modules/access';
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

  let refundPage = opts.refundPage;
  let highlightedRefundId: number | null = null;
  if (opts.refundId !== undefined && Number.isInteger(opts.refundId) && opts.refundId > 0) {
    const foundPage = await findFailedRefundPage(db, opts.refundId, opts.pageSize);
    if (foundPage !== null) {
      highlightedRefundId = opts.refundId;
      if (refundPage === undefined) refundPage = foundPage;
    }
  }

  const [refundsRes, jobsRes] = await Promise.all([
    listFailedRefundsPage(db, { page: refundPage, pageSize: opts.pageSize }),
    listDeadJobsPage(db, { page: opts.jobPage, pageSize: opts.pageSize }),
  ]);
  return {
    ok: true,
    value: {
      failedRefunds: refundsRes.items,
      deadJobs: jobsRes.items,
      failedRefundsPage: { page: refundsRes.page, pages: refundsRes.pages, total: refundsRes.total },
      deadJobsPage: { page: jobsRes.page, pages: jobsRes.pages, total: jobsRes.total },
      highlightedRefundId,
    },
  };
}

export async function adminRetryFailedRefund(
  db: Db,
  actor: Viewer | null,
  refundId: number,
  gateways: PaymentGatewayRegistry,
): Promise<Result<{ refundId: number; attempt: number }, AdminRecoveryError>> {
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
