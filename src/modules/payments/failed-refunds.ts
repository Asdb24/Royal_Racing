import { desc, eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { orders, payments, refunds } from '@/db/schema';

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

const MAX_PG_INT4 = 2_147_483_647;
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
