import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { resaleListings } from '@/db/schema';
import { requireActor } from '@/modules/access';
import type { Result, Viewer } from '@/modules/identity';

export interface AdminOrderActiveResale {
  status: 'listed' | 'held';
  askPriceMinor: number;
}

export async function listActiveResaleByOrder(
  db: Db,
  actor: Viewer | null,
  orderId: number,
): Promise<Result<Map<number, AdminOrderActiveResale>, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  const byTicketId = new Map<number, AdminOrderActiveResale>();
  if (!isPgId(orderId)) return { ok: true, value: byTicketId };
  const conditions = [
    eq(resaleListings.sellerOrderId, orderId),
    inArray(resaleListings.status, ['listed', 'held']),
  ];
  if (auth.value.isDemo) {
    conditions.push(eq(resaleListings.isDemo, true));
  }
  const rows = await db
    .select({
      ticketId: resaleListings.ticketId,
      status: resaleListings.status,
      askPriceMinor: resaleListings.askPriceMinor,
    })
    .from(resaleListings)
    .where(and(...conditions));
  for (const row of rows) {
    if (row.status === 'listed' || row.status === 'held') {
      byTicketId.set(row.ticketId, { status: row.status, askPriceMinor: row.askPriceMinor });
    }
  }
  return { ok: true, value: byTicketId };
}
