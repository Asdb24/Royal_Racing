import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';

export async function lockResaleListingsForOrder(
  tdb: Db,
  ticketIds: readonly number[],
): Promise<number[]> {
  if (ticketIds.length === 0) return [];
  const rows = await queryRows<{ id: number }>(
    tdb,
    sql`
      SELECT id FROM resale_listings
      WHERE ticket_id = ANY(${sql.param([...ticketIds])}::int[])
        AND status IN ('listed', 'held')
      ORDER BY id ASC
      FOR UPDATE
    `,
  );
  return rows.map((r) => Number(r.id));
}
