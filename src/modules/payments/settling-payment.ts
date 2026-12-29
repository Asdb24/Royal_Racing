import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';

export interface SettlingPayment {
  id: number;
  amountMinor: number;
  refundedMinor: number;
}

export async function selectSettlingPayment(
  tdb: Db,
  order: { id: number; currency: 'USD' | 'JPY'; totalMinor: number },
): Promise<SettlingPayment | null> {
  const payRows = await queryRows<{
    id: number;
    amount_minor: number;
    currency: 'USD' | 'JPY';
    status: string;
  }>(
    tdb,
    sql`SELECT id, amount_minor, currency, status FROM payments WHERE order_id = ${order.id} ORDER BY id FOR UPDATE`,
  );
  const refundedRows = await queryRows<{
    payment_id: number;
    refunded: number;
    is_excluded: boolean;
  }>(
    tdb,
    sql`
      SELECT payment_id, COALESCE(sum(amount_minor), 0)::int AS refunded,
        bool_or(key LIKE 'dup_pay:%' OR key LIKE 'mismatch:%') AS is_excluded
      FROM refunds WHERE order_id = ${order.id} GROUP BY payment_id
    `,
  );
  const byPay = new Map(
    refundedRows.map((r) => [
      Number(r.payment_id),
      { refunded: Number(r.refunded), excluded: Boolean(r.is_excluded) },
    ]),
  );
  const match = payRows.find(
    (p) =>
      p.status === 'succeeded' &&
      p.currency === order.currency &&
      Number(p.amount_minor) === Number(order.totalMinor) &&
      !byPay.get(Number(p.id))?.excluded,
  );
  if (!match) return null;
  return {
    id: Number(match.id),
    amountMinor: Number(match.amount_minor),
    refundedMinor: byPay.get(Number(match.id))?.refunded ?? 0,
  };
}
