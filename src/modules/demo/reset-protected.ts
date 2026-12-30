import { sql } from 'drizzle-orm';

/** Ballots with somebody at the checkout right now. All their entries stay, or the published result could not be checked. */
export const PROTECTED_LOTTERIES = sql`
  SELECT le.lottery_id
  FROM lottery_entries le
  JOIN orders a ON a.id = le.order_id OR a.lottery_entry_id = le.id
  WHERE a.is_demo = true AND a.status = 'pending' AND a.expires_at > clock_timestamp()
`;

/** For a query that reads `orders o`. */
export const ORDER_IN_PROTECTED_LOTTERY = sql`EXISTS (
  SELECT 1 FROM lottery_entries e
  WHERE (e.id = o.lottery_entry_id OR e.order_id = o.id) AND e.lottery_id IN (${PROTECTED_LOTTERIES})
)`;

/** Resale listings currently held by a demo buyer at checkout right now. */
export const PROTECTED_RESALE_LISTINGS = sql`
  SELECT rl.id
  FROM resale_listings rl
  JOIN orders a ON a.id = rl.held_by_order_id OR a.resale_listing_id = rl.id
  WHERE a.is_demo = true AND a.status = 'pending' AND a.expires_at > clock_timestamp()
`;

/** For a query that reads `orders o`: protects seller order and active buyer hold order. */
export const ORDER_IN_PROTECTED_RESALE = sql`EXISTS (
  SELECT 1 FROM resale_listings rl
  WHERE (rl.seller_order_id = o.id OR rl.held_by_order_id = o.id OR rl.sold_to_order_id = o.id)
    AND rl.id IN (${PROTECTED_RESALE_LISTINGS})
)`;
