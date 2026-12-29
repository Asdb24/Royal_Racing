import { desc, eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { orders, payments, refunds } from '@/db/schema';
import { enqueue } from '@/modules/outbox';
import { formatRefundIdempotencyKey } from './refunds-ops';

export interface FailedRefundView {
  id: number;
  orderId: number;
  orderCode: string;
  paymentId: number;
  amountMinor: number;
  currency: 'USD' | 'JPY';
  reason: 'customer' | 'admin' | 'race_day_cancelled' | 'late_payment' | 'amount_mismatch';
  note: string | null;
  key: string;
  attempt: number;
  gatewayRef: string | null;
  lastFailedAt: Date | null;
  createdAt: Date;
}

export interface FailedRefundPageResult {
  items: FailedRefundView[];
  total: number;
  page: number;
  pages: number;
}

const DEFAULT_RECOVERY_PAGE_SIZE = 20;

function failedRefundSelect(db: Db) {
  return db
    .select({
      id: refunds.id,
      orderId: refunds.orderId,
      orderCode: orders.code,
      paymentId: refunds.paymentId,
      amountMinor: refunds.amountMinor,
      currency: payments.currency,
      reason: refunds.reason,
      note: refunds.note,
      key: refunds.key,
      attempt: refunds.attempt,
      gatewayRef: refunds.gatewayRef,
      lastFailedAt: refunds.lastFailedAt,
      createdAt: refunds.createdAt,
    })
    .from(refunds)
    .innerJoin(orders, eq(refunds.orderId, orders.id))
    .innerJoin(payments, eq(refunds.paymentId, payments.id))
    .where(eq(refunds.status, 'failed'))
    .orderBy(desc(refunds.createdAt), desc(refunds.id));
}

export async function listFailedRefunds(db: Db): Promise<FailedRefundView[]> {
  return failedRefundSelect(db);
}

export async function listFailedRefundsPage(
  db: Db,
  opts: { page?: number; pageSize?: number } = {},
): Promise<FailedRefundPageResult> {
  const pageSize = Math.max(1, Math.min(Math.trunc(opts.pageSize ?? DEFAULT_RECOVERY_PAGE_SIZE), 100));
  const [countRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(refunds)
    .where(eq(refunds.status, 'failed'));
  const total = Number(countRow?.total ?? 0);
  if (total === 0) {
    return { items: [], total: 0, page: 1, pages: 1 };
  }
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const rawPage = opts.page ?? 1;
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? Math.min(rawPage, pages) : 1;
  const items = await failedRefundSelect(db)
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { items, total, page, pages };
}

export async function findFailedRefundPage(
  db: Db,
  refundId: number,
  pageSize = DEFAULT_RECOVERY_PAGE_SIZE,
): Promise<number | null> {
  if (!Number.isInteger(refundId) || refundId <= 0 || refundId > MAX_PG_INT4) return null;
  const safeSize = Math.max(1, Math.min(Math.trunc(pageSize), 100));
  const rows = await queryRows<{ pos: number }>(
    db,
    sql`
      SELECT pos::int FROM (
        SELECT id, row_number() OVER (ORDER BY created_at DESC, id DESC) AS pos
        FROM refunds
        WHERE status = 'failed'
      ) ranked
      WHERE id = ${refundId}
    `,
  );
  const pos = rows[0]?.pos;
  if (!pos) return null;
  return Math.ceil(Number(pos) / safeSize);
}

const MAX_PG_INT4 = 2_147_483_647;

export async function retryFailedRefund(
  db: Db,
  refundId: number,
): Promise<{ ok: true; value: { attempt: number; idempotencyKey: string } } | { ok: false; error: 'NOT_FOUND' | 'NOT_FAILED' }> {
  if (!Number.isInteger(refundId) || refundId <= 0 || refundId > MAX_PG_INT4) {
    return { ok: false, error: 'NOT_FOUND' };
  }
  return db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    // Canonical lock order between outbox and refunds: outbox -> refunds
    await tdb.execute(sql`
      SELECT id FROM outbox
      WHERE kind = 'send_refund' AND done_at IS NULL AND payload->>'refundId' = ${String(refundId)}
      ORDER BY id FOR UPDATE
    `);
    const row = (await queryRows<{
      id: number; status: string; attempt: number; key: string;
      key_version: number; failure_confirmed: boolean;
    }>(
      tdb,
      sql`SELECT id, status, attempt, key, key_version, failure_confirmed FROM refunds WHERE id = ${refundId} FOR UPDATE`,
    ))[0];
    if (!row) return { ok: false as const, error: 'NOT_FOUND' as const };
    if (row.status !== 'failed') return { ok: false as const, error: 'NOT_FAILED' as const };

    const nextAttempt = Number(row.attempt) + 1;
    const confirmed = Boolean(row.failure_confirmed);
    const nextKeyVersion = confirmed ? Number(row.key_version) + 1 : Number(row.key_version);
    await tdb.execute(sql`
      UPDATE refunds
      SET status = 'queued',
          attempt = ${nextAttempt},
          key_version = ${nextKeyVersion},
          dispatch_count = ${confirmed ? sql`0` : sql`dispatch_count`},
          failure_confirmed = false,
          previous_gateway_refs = CASE
            WHEN gateway_ref IS NULL THEN previous_gateway_refs
            WHEN gateway_ref = ANY(previous_gateway_refs) THEN previous_gateway_refs
            ELSE array_append(previous_gateway_refs, gateway_ref)
          END,
          gateway_ref = NULL
      WHERE id = ${refundId}
    `);
    await tdb.execute(sql`
      UPDATE outbox SET done_at = clock_timestamp(), locked_until = NULL
      WHERE kind = 'send_refund' AND done_at IS NULL AND payload->>'refundId' = ${String(refundId)}
    `);
    await enqueue(tdb, {
      kind: 'send_refund',
      payload: { refundId, attempt: nextAttempt },
      dedupeKey: `send_refund:${refundId}:${nextAttempt}`,
    });
    return {
      ok: true as const,
      value: { attempt: nextAttempt, idempotencyKey: formatRefundIdempotencyKey(row.key, nextKeyVersion) },
    };
  });
}
