import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';

export interface ActiveResaleSummary {
  id: number;
  status: 'listed' | 'held';
  askPriceMinor: number;
}

export async function loadActiveResaleMap(
  db: Db,
  ticketIds: readonly number[],
): Promise<Map<number, ActiveResaleSummary>> {
  const map = new Map<number, ActiveResaleSummary>();
  if (ticketIds.length === 0) return map;
  const rows = await queryRows<{ id: number; ticket_id: number; status: 'listed' | 'held'; ask_price_minor: number }>(
    db,
    sql`
      SELECT id, ticket_id, status, ask_price_minor
      FROM resale_listings
      WHERE ticket_id = ANY(${sql.param([...ticketIds])}::int[])
        AND status IN ('listed', 'held')
    `,
  );
  for (const r of rows) {
    map.set(Number(r.ticket_id), {
      id: Number(r.id),
      status: r.status,
      askPriceMinor: Number(r.ask_price_minor),
    });
  }
  return map;
}

export async function loadOrderActiveNonListedTicketCounts(
  db: Db,
  orderIds: readonly number[],
): Promise<Map<number, number>> {
  const map = new Map<number, number>();
  const uniqueOrderIds = [...new Set(orderIds)];
  if (uniqueOrderIds.length === 0) return map;
  const rows = await queryRows<{ order_id: number; c: number }>(
    db,
    sql`
      SELECT t.order_id, count(*)::int AS c
      FROM tickets t
      WHERE t.order_id = ANY(${sql.param(uniqueOrderIds)}::int[])
        AND t.status IN ('valid', 'used')
        AND NOT EXISTS (
          SELECT 1 FROM resale_listings rl
          WHERE rl.ticket_id = t.id AND rl.status IN ('listed', 'held')
        )
      GROUP BY t.order_id
    `,
  );
  for (const r of rows) {
    map.set(Number(r.order_id), Number(r.c));
  }
  return map;
}
