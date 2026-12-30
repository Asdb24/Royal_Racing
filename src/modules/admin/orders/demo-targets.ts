import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';

/** Orders keep their demo mark for life, so these answers stay true without a lock. */
export async function isDemoRefund(db: Db, refundId: number): Promise<boolean> {
  if (!isPgId(refundId)) return false;
  const [row] = await queryRows<{ is_demo: boolean }>(
    db,
    sql`SELECT o.is_demo FROM refunds r JOIN orders o ON o.id = r.order_id WHERE r.id = ${refundId}`,
  );
  return row?.is_demo === true;
}

export async function isDemoJob(db: Db, jobId: number): Promise<boolean> {
  if (!isPgId(jobId)) return false;
  const [row] = await queryRows<{ is_demo: boolean | null }>(
    db,
    sql`
      SELECT COALESCE(
        (SELECT o.is_demo FROM orders o WHERE o.id::text = ob.payload->>'orderId'),
        (SELECT o.is_demo FROM refunds r JOIN orders o ON o.id = r.order_id WHERE r.id::text = ob.payload->>'refundId'),
        (SELECT o.is_demo FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.id::text = ob.payload->>'paymentId')
      ) AS is_demo
      FROM outbox ob WHERE ob.id = ${jobId}
    `,
  );
  return row?.is_demo === true;
}
