import type { Db } from '@/db/client';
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
} from '@/modules/payments';
import { lockAndVerifyActor, requireActor } from '../actor';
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

class RecoveryRollbackError extends Error {
  readonly payload: AdminRecoveryError;
  constructor(payload: AdminRecoveryError) {
    super('Recovery rollback');
    this.payload = payload;
  }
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
): Promise<Result<{ refundId: number; attempt: number }, AdminRecoveryError>> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;

  try {
    const value = await db.transaction(async (tx) => {
      const tdb = tx as unknown as Db;
      const auth = await lockAndVerifyActor(tdb, actor, 'admin');
      if (!auth.ok) throw new RecoveryRollbackError(auth.error);

      const res = await retryFailedRefund(tdb, refundId);
      if (!res.ok) throw new RecoveryRollbackError(res.error);

      await recordAudit(tdb, {
        actorId: auth.value.id,
        action: 'refund.retry',
        entity: 'refund',
        entityId: String(refundId),
        before: { status: 'failed' },
        after: { status: 'queued', attempt: res.value.attempt },
      });
      return { refundId, attempt: res.value.attempt };
    });
    return { ok: true, value };
  } catch (err) {
    if (err instanceof RecoveryRollbackError) {
      return { ok: false, error: err.payload };
    }
    throw err;
  }
}

export async function adminRetryDeadJob(
  db: Db,
  actor: Viewer | null,
  jobId: number,
): Promise<Result<{ id: number; kind: OutboxKind }, AdminRecoveryError>> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;

  try {
    const value = await db.transaction(async (tx) => {
      const tdb = tx as unknown as Db;
      const auth = await lockAndVerifyActor(tdb, actor, 'admin');
      if (!auth.ok) throw new RecoveryRollbackError(auth.error);

      const res = await retryDeadJob(tdb, jobId);
      if (!res.ok) throw new RecoveryRollbackError(res.error);

      await recordAudit(tdb, {
        actorId: auth.value.id,
        action: 'outbox.retry',
        entity: 'outbox',
        entityId: String(jobId),
        before: { status: 'dead' },
        after: { status: 'queued', kind: res.value.kind },
      });
      return res.value;
    });
    return { ok: true, value };
  } catch (err) {
    if (err instanceof RecoveryRollbackError) {
      return { ok: false, error: err.payload };
    }
    throw err;
  }
}
