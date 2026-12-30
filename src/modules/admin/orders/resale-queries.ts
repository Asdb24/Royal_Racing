import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';

export async function fetchOrderActiveResaleCount(db: Db, orderId: number): Promise<number> {
  const [row] = await queryRows<{ c: number }>(
    db,
    sql`
      SELECT count(*)::int AS c
      FROM resale_listings rl
      JOIN tickets t ON t.id = rl.ticket_id
      WHERE t.order_id = ${orderId}
        AND rl.status IN ('listed', 'held')
    `,
  );
  return Number(row?.c ?? 0);
}
