import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { PROTECTED_RESALE_LISTINGS } from './reset-protected';

const RESALE_BATCH_SIZE = 50;

/** A resold ticket links orders in a chain, so one order that must stay keeps every listing and order tied to it. */
function keepWholeResaleChains(
  orderIds: readonly number[],
  listings: ReadonlyArray<{ id: number; isProtected: boolean; orderIds: readonly number[] }>,
): { safeOrderIds: number[]; doomedListingIds: number[] } {
  const safeOrders = new Set(orderIds);
  const doomed = new Set(listings);
  let settled = false;
  while (!settled) {
    settled = true;
    for (const listing of doomed) {
      if (!listing.isProtected && listing.orderIds.every((id) => safeOrders.has(id))) continue;
      doomed.delete(listing);
      for (const id of listing.orderIds) safeOrders.delete(id);
      settled = false;
    }
  }
  return {
    safeOrderIds: orderIds.filter((id) => safeOrders.has(id)),
    doomedListingIds: [...doomed].map((listing) => listing.id),
  };
}

export async function lockResaleForOrderBatch(
  tdb: Db,
  orderIds: readonly number[],
  ticketIds: readonly number[],
): Promise<{ safeOrderIds: number[]; doomedListingIds: number[] }> {
  const ordArr = sql`${sql.param([...orderIds])}::int[]`;
  const tktArr = sql`${sql.param([...ticketIds])}::int[]`;
  const rows = await queryRows<{
    id: number;
    seller_order_id: number;
    held_by_order_id: number | null;
    sold_to_order_id: number | null;
    is_protected: boolean;
    ref_order_ids: number[];
  }>(
    tdb,
    sql`
      SELECT rl.id, rl.seller_order_id, rl.held_by_order_id, rl.sold_to_order_id,
        (rl.id IN (${PROTECTED_RESALE_LISTINGS})) AS is_protected,
        ARRAY(SELECT o2.id FROM orders o2 WHERE o2.resale_listing_id = rl.id) AS ref_order_ids
      FROM resale_listings rl
      WHERE rl.seller_order_id = ANY(${ordArr})
         OR rl.held_by_order_id = ANY(${ordArr})
         OR rl.sold_to_order_id = ANY(${ordArr})
         OR (cardinality(${tktArr}) > 0 AND rl.ticket_id = ANY(${tktArr}))
      ORDER BY rl.id ASC
      FOR UPDATE OF rl
    `,
  );
  const listings = rows.map((r) => ({
    id: Number(r.id),
    isProtected: r.is_protected,
    orderIds: [r.seller_order_id, r.held_by_order_id, r.sold_to_order_id, ...r.ref_order_ids]
      .filter((id): id is number => id !== null)
      .map(Number),
  }));
  return keepWholeResaleChains(orderIds, listings);
}

/**
 * Adds every order tied to the same resale listings. A seller, a buyer and any earlier buyer point at each other,
 * so they are deleted in one transaction: an order that lost its listing would settle a late payment as a normal sale.
 */
export async function withResaleLinkedOrders(
  tdb: Db,
  candidates: ReadonlyArray<{ id: number; user_id: string | null }>,
): Promise<Array<{ id: number; user_id: string | null }>> {
  const ids = candidates.map((r) => Number(r.id));
  return queryRows<{ id: number; user_id: string | null }>(
    tdb,
    sql`
      WITH RECURSIVE resale_links (listing_id, order_id) AS (
        SELECT id, seller_order_id FROM resale_listings WHERE is_demo = true
        UNION SELECT id, held_by_order_id FROM resale_listings WHERE is_demo = true AND held_by_order_id IS NOT NULL
        UNION SELECT id, sold_to_order_id FROM resale_listings WHERE is_demo = true AND sold_to_order_id IS NOT NULL
        UNION SELECT resale_listing_id, id FROM orders WHERE is_demo = true AND resale_listing_id IS NOT NULL
      ),
      linked (order_id) AS (
        SELECT unnest(${sql.param(ids)}::int[])
        UNION
        SELECT other.order_id
        FROM linked l
        JOIN resale_links own ON own.order_id = l.order_id
        JOIN resale_links other ON other.listing_id = own.listing_id
      )
      SELECT o.id, o.user_id FROM orders o JOIN linked l ON l.order_id = o.id ORDER BY o.id ASC
    `,
  );
}

async function lockAndDeleteDemoResaleBatch(
  tdb: Db,
  candidateIds: readonly number[],
): Promise<number> {
  const candArr = sql`${sql.param([...candidateIds])}::int[]`;
  const pre = await queryRows<{ race_day_id: number; seller_user_id: string | null; seller_order_id: number; ticket_id: number }>(
    tdb,
    sql`
      SELECT race_day_id, seller_user_id, seller_order_id, ticket_id
      FROM resale_listings
      WHERE id = ANY(${candArr}) AND is_demo = true
    `,
  );
  if (pre.length === 0) return 0;
  const dayIds = [...new Set(pre.map((r) => Number(r.race_day_id)))].sort((a, b) => a - b);
  const userIds = [...new Set(pre.map((r) => r.seller_user_id).filter((id): id is string => typeof id === 'string'))].sort();
  const orderIds = [...new Set(pre.map((r) => Number(r.seller_order_id)))].sort((a, b) => a - b);
  const ticketIds = [...new Set(pre.map((r) => Number(r.ticket_id)))].sort((a, b) => a - b);

  await tdb.execute(sql`SELECT id FROM race_days WHERE id = ANY(${sql.param(dayIds)}::int[]) ORDER BY id ASC FOR SHARE`);
  if (userIds.length > 0) {
    await tdb.execute(sql`SELECT id FROM users WHERE id = ANY(${sql.param(userIds)}::text[]) ORDER BY id ASC FOR UPDATE`);
  }
  await tdb.execute(sql`SELECT id FROM orders WHERE id = ANY(${sql.param(orderIds)}::int[]) ORDER BY id ASC FOR UPDATE`);
  await tdb.execute(sql`SELECT id FROM tickets WHERE id = ANY(${sql.param(ticketIds)}::int[]) ORDER BY id ASC FOR UPDATE`);

  const locked = await queryRows<{ id: number; is_protected: boolean; has_ref_order: boolean }>(
    tdb,
    sql`
      SELECT rl.id,
        (rl.id IN (${PROTECTED_RESALE_LISTINGS})) AS is_protected,
        EXISTS (SELECT 1 FROM orders o WHERE o.resale_listing_id = rl.id) AS has_ref_order
      FROM resale_listings rl
      WHERE rl.id = ANY(${candArr}) AND rl.is_demo = true
      ORDER BY rl.id ASC
      FOR UPDATE OF rl
    `,
  );
  const doomed = locked.filter((r) => !r.is_protected && !r.has_ref_order).map((r) => Number(r.id));
  if (doomed.length === 0) return 0;
  const doomedText = sql`${sql.param(doomed.map(String))}::text[]`;
  await tdb.execute(sql`
    DELETE FROM outbox
    WHERE kind = 'resale_sold_mail' AND payload->>'listingId' = ANY(${doomedText})
  `);
  await tdb.execute(sql`DELETE FROM resale_listings WHERE id = ANY(${sql.param(doomed)}::int[])`);
  return doomed.length;
}

/** Runs after demo orders are gone to remove any remaining unprotected demo listings. */
export async function deleteDemoResaleListingsBatched(
  db: Db,
  onBatch?: () => Promise<boolean>,
): Promise<{ deletedListings: number; leaseLost: boolean }> {
  let afterId = 0;
  let deletedListings = 0;
  while (true) {
    if (onBatch && !(await onBatch())) return { deletedListings, leaseLost: true };
    const candidates = await queryRows<{ id: number }>(
      db,
      sql`
        SELECT rl.id FROM resale_listings rl
        WHERE rl.is_demo = true
          AND rl.id > ${afterId}
          AND rl.id NOT IN (${PROTECTED_RESALE_LISTINGS})
        ORDER BY rl.id ASC
        LIMIT ${RESALE_BATCH_SIZE}
      `,
    );
    if (candidates.length === 0) break;
    afterId = Number(candidates[candidates.length - 1]!.id);
    const ids = candidates.map((r) => Number(r.id)).sort((a, b) => a - b);
    deletedListings += await db.transaction((tx) => lockAndDeleteDemoResaleBatch(tx as unknown as Db, ids));
  }
  return { deletedListings, leaseLost: false };
}
