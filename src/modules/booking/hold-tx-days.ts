import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';

export interface PendingOrderContext {
  orderId: number;
  raceDayIds: number[];
  seatIds: number[];
  ticketIds: number[];
  resaleListingId: number | null;
}

export interface LockedRaceDay {
  status: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
  firstRaceAt: Date;
}

export const MAX_PENDING_CONTEXT_RETRIES = 3;

function sortedUnique(ids: readonly number[]): number[] {
  return [...new Set(ids)].sort((a, b) => a - b);
}

function sameNumberArray(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function buildPendingOrderContext(input: {
  orderId: number;
  orderRaceDayId: number;
  itemRaceDayIds: readonly number[];
  itemSeatIds: readonly number[];
  ticketIds?: readonly number[];
  resaleListingId?: number | null;
}): PendingOrderContext {
  return {
    orderId: input.orderId,
    raceDayIds: sortedUnique([input.orderRaceDayId, ...input.itemRaceDayIds]),
    seatIds: sortedUnique(input.itemSeatIds),
    ticketIds: sortedUnique(input.ticketIds ?? []),
    resaleListingId: input.resaleListingId ?? null,
  };
}

export function pendingOrderContextMatches(
  preRead: PendingOrderContext | null,
  locked: PendingOrderContext | null,
): boolean {
  if (preRead === null || locked === null) {
    return preRead === locked;
  }
  return (
    preRead.orderId === locked.orderId &&
    preRead.resaleListingId === locked.resaleListingId &&
    sameNumberArray(preRead.raceDayIds, locked.raceDayIds) &&
    sameNumberArray(preRead.seatIds, locked.seatIds) &&
    sameNumberArray(preRead.ticketIds, locked.ticketIds)
  );
}

export async function preReadPendingOrderContext(
  db: Db,
  userId: string,
): Promise<PendingOrderContext | null> {
  const orderRows = await queryRows<{ id: number; race_day_id: number; resale_listing_id: number | null }>(
    db,
    sql`SELECT id, race_day_id, resale_listing_id FROM orders WHERE user_id = ${userId} AND status = 'pending' LIMIT 1`,
  );
  const order = orderRows[0];
  if (!order) return null;

  const orderId = Number(order.id);
  const resaleListingId = order.resale_listing_id === null ? null : Number(order.resale_listing_id);
  const itemRows = await queryRows<{ race_day_id: number; seat_id: number }>(
    db,
    sql`SELECT race_day_id, seat_id FROM order_items WHERE order_id = ${orderId}`,
  );
  let ticketIds: number[] = [];
  if (resaleListingId !== null) {
    const rlRows = await queryRows<{ ticket_id: number }>(
      db,
      sql`SELECT ticket_id FROM resale_listings WHERE id = ${resaleListingId}`,
    );
    ticketIds = rlRows.map((r) => Number(r.ticket_id));
  }
  return buildPendingOrderContext({
    orderId,
    orderRaceDayId: Number(order.race_day_id),
    itemRaceDayIds: itemRows.map((r) => Number(r.race_day_id)),
    itemSeatIds: itemRows.map((r) => Number(r.seat_id)),
    ticketIds,
    resaleListingId,
  });
}

export async function lockRaceDaysForShare(
  tx: Db,
  raceDayIds: readonly number[],
): Promise<Map<number, LockedRaceDay>> {
  const sorted = sortedUnique(raceDayIds);
  if (sorted.length === 0) return new Map();
  const idList = sql.join(sorted.map((id) => sql`${id}::int`), sql`, `);
  const rows = await queryRows<{
    id: number;
    status: LockedRaceDay['status'];
    first_race_at: Date | string;
  }>(
    tx,
    sql`SELECT id, status, first_race_at FROM race_days WHERE id IN (${idList}) ORDER BY id ASC FOR SHARE`,
  );
  return new Map(
    rows.map((r) => [
      Number(r.id),
      { status: r.status, firstRaceAt: new Date(r.first_race_at) },
    ]),
  );
}

async function applyOrderAndClaimTruncation(
  tdb: Db,
  candidates: ReadonlyArray<{ id: number; cap: Date | string }>,
): Promise<number> {
  const candIds = sql`ARRAY[${sql.join(candidates.map((r) => sql`${Number(r.id)}::int`), sql`, `)}]::int[]`;
  const candCaps = sql`ARRAY[${sql.join(candidates.map((r) => sql`${new Date(r.cap).toISOString()}::timestamptz`), sql`, `)}]::timestamptz[]`;
  const locked = await queryRows<{ id: number; cap: Date | string }>(
    tdb,
    sql`
      SELECT o.id, c.cap FROM orders o JOIN UNNEST(${candIds}, ${candCaps}) AS c(id, cap) ON c.id = o.id
      WHERE o.status = 'pending' AND o.expires_at > c.cap ORDER BY o.id ASC FOR UPDATE OF o
    `,
  );
  if (locked.length === 0) return 0;

  const lockedIds = sql`ARRAY[${sql.join(locked.map((r) => sql`${Number(r.id)}::int`), sql`, `)}]::int[]`;
  const lockedCaps = sql`ARRAY[${sql.join(locked.map((r) => sql`${new Date(r.cap).toISOString()}::timestamptz`), sql`, `)}]::timestamptz[]`;
  const updated = await queryRows<{ id: number; expires_at: Date | string }>(
    tdb,
    sql`
      UPDATE orders o SET expires_at = LEAST(o.expires_at, c.cap)
      FROM UNNEST(${lockedIds}, ${lockedCaps}) AS c(id, cap)
      WHERE o.id = c.id AND o.status = 'pending' AND o.expires_at > c.cap
      RETURNING o.id, o.expires_at
    `,
  );
  if (updated.length === 0) return 0;

  const cutIds = sql`ARRAY[${sql.join(updated.map((r) => sql`${Number(r.id)}::int`), sql`, `)}]::int[]`;
  const cutExpires = sql`ARRAY[${sql.join(updated.map((r) => sql`${new Date(r.expires_at).toISOString()}::timestamptz`), sql`, `)}]::timestamptz[]`;
  await tdb.execute(sql`
    SELECT sc.race_day_id, sc.seat_id FROM seat_claims sc
    WHERE sc.order_id = ANY(${cutIds}) AND sc.state = 'held'
    ORDER BY sc.race_day_id ASC, sc.seat_id ASC FOR UPDATE
  `);
  await tdb.execute(sql`
    UPDATE seat_claims sc SET expires_at = LEAST(sc.expires_at, c.new_expires_at)
    FROM UNNEST(${cutIds}, ${cutExpires}) AS c(order_id, new_expires_at)
    WHERE sc.order_id = c.order_id AND sc.state = 'held'
  `);
  // Step 13: keep held resale listing expiry capped to the shortened order expiry.
  await tdb.execute(sql`
    SELECT rl.id FROM resale_listings rl
    WHERE rl.held_by_order_id = ANY(${cutIds}) AND rl.status = 'held'
    ORDER BY rl.id ASC FOR UPDATE
  `);
  await tdb.execute(sql`
    UPDATE resale_listings rl SET hold_expires_at = LEAST(rl.hold_expires_at, c.new_expires_at)
    FROM UNNEST(${cutIds}, ${cutExpires}) AS c(order_id, new_expires_at)
    WHERE rl.held_by_order_id = c.order_id AND rl.status = 'held'
  `);
  return updated.length;
}

/**
 * Truncates pending orders and their held seat_claims so no hold survives past
 * the earliest `first_race_at` across all race days inside that order.
 * Caller must already hold locks on the modified `race_days` (step 1).
 * Locks `6. orders (id ASC FOR UPDATE)` -> `10. seat_claims (race_day_id, seat_id ASC FOR UPDATE)`.
 */
export async function truncatePendingHoldsForRaceDays(
  tdb: Db,
  raceDayIds: readonly number[],
): Promise<number> {
  const uniqueDays = sortedUnique(raceDayIds);
  if (uniqueDays.length === 0) return 0;
  const dayArraySql = sql`ARRAY[${sql.join(uniqueDays.map((id) => sql`${id}::int`), sql`, `)}]::int[]`;
  const candidates = await queryRows<{ id: number; cap: Date | string }>(
    tdb,
    sql`
      WITH candidate_orders AS (
        SELECT DISTINCT o.id FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE oi.race_day_id = ANY(${dayArraySql}) AND o.status = 'pending'
      ), caps AS (
        SELECT oi.order_id, MIN(rd.first_race_at) AS cap
        FROM candidate_orders co JOIN order_items oi ON oi.order_id = co.id JOIN race_days rd ON rd.id = oi.race_day_id
        GROUP BY oi.order_id
      )
      SELECT o.id, c.cap FROM orders o JOIN caps c ON c.order_id = o.id
      WHERE o.status = 'pending' AND o.expires_at > c.cap ORDER BY o.id ASC
    `,
  );
  return candidates.length === 0 ? 0 : applyOrderAndClaimTruncation(tdb, candidates);
}
