import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { orderAddOns } from '@/db/schema';
import type { Currency } from './events';

export interface LockedAddOnRow {
  id: number;
  price_minor: number;
  currency: Currency;
  capacity: number;
}

export async function lockAddOnsForCheckout(
  tdb: Db,
  raceDayIds: readonly number[],
  requested: ReadonlyArray<{ raceDayAddOnId: number; quantity: number }>,
): Promise<LockedAddOnRow[] | null> {
  if (requested.length === 0) return [];
  if (raceDayIds.length === 0) return null;
  const idList = sql.join(requested.map((a) => sql`${a.raceDayAddOnId}::int`), sql`, `);
  const dayList = sql.join([...new Set(raceDayIds)].sort((a, b) => a - b).map((id) => sql`${id}::int`), sql`, `);
  const locked = await queryRows<LockedAddOnRow>(
    tdb,
    sql`
      SELECT id, price_minor, currency, capacity
      FROM race_day_add_ons
      WHERE id IN (${idList}) AND race_day_id IN (${dayList})
      ORDER BY id FOR UPDATE
    `,
  );
  return locked.length === requested.length ? locked : null;
}

export async function lockLotteryEntryForShare(tdb: Db, entryId: number) {
  const rows = await queryRows<{
    id: number;
    user_id: string | null;
    status: string;
    claim_expires_at: Date | string | null;
  }>(
    tdb,
    sql`SELECT id, user_id, status, claim_expires_at FROM lottery_entries WHERE id = ${entryId} FOR SHARE`,
  );
  return rows[0] ?? null;
}

export async function reserveOrderAddOns(
  tdb: Db,
  orderId: number,
  currency: Currency,
  requested: ReadonlyArray<{ raceDayAddOnId: number; quantity: number }>,
  locked: readonly LockedAddOnRow[],
  now: Date,
): Promise<number | null> {
  await tdb.delete(orderAddOns).where(eq(orderAddOns.orderId, orderId));
  if (requested.length === 0) return 0;
  const idList = sql.join(requested.map((a) => sql`${a.raceDayAddOnId}::int`), sql`, `);
  const usedRows = await queryRows<{ race_day_add_on_id: number; used: number }>(
    tdb,
    sql`
      SELECT oa.race_day_add_on_id, COALESCE(sum(oa.quantity), 0)::int AS used
      FROM order_add_ons oa JOIN orders o ON o.id = oa.order_id
      WHERE oa.race_day_add_on_id IN (${idList})
        AND oa.order_id <> ${orderId} AND oa.cancelled_at IS NULL
        AND (o.status IN ('paid', 'partially_refunded') OR (o.status = 'pending' AND o.expires_at > ${now.toISOString()}::timestamptz))
      GROUP BY oa.race_day_add_on_id
    `,
  );
  const byId = new Map(locked.map((r) => [Number(r.id), r]));
  const usedById = new Map(usedRows.map((r) => [Number(r.race_day_add_on_id), Number(r.used)]));
  let addOnsMinor = 0;
  for (const choice of requested) {
    const row = byId.get(choice.raceDayAddOnId)!;
    const used = usedById.get(choice.raceDayAddOnId) ?? 0;
    if (row.currency !== currency || used + choice.quantity > Number(row.capacity)) {
      return null;
    }
    await tdb.insert(orderAddOns).values({
      orderId,
      raceDayAddOnId: choice.raceDayAddOnId,
      quantity: choice.quantity,
      unitMinor: Number(row.price_minor),
      currency,
    });
    addOnsMinor += Number(row.price_minor) * choice.quantity;
  }
  return addOnsMinor;
}
