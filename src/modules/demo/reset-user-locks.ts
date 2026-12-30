import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';

/**
 * The delete triggers lock one buyer after another, so two buyers in one batch could be
 * locked in the opposite order of a sale. Lock everything they touch first, in the shared order.
 */
async function lockUserTicketsAndSecondary(
  tdb: Db,
  ids: ReturnType<typeof sql>,
  pendingOfUsers: ReturnType<typeof sql>,
  ticketsOfUsers: ReturnType<typeof sql>,
): Promise<void> {
  await tdb.execute(sql`SELECT id FROM tickets WHERE id IN (${ticketsOfUsers}) ORDER BY id ASC FOR UPDATE`);
  await tdb.execute(sql`
    SELECT id FROM ticket_transfers
    WHERE from_user_id = ANY(${ids}) OR to_user_id = ANY(${ids})
    ORDER BY id ASC FOR UPDATE
  `);
  await tdb.execute(sql`
    SELECT id FROM resale_listings
    WHERE (seller_user_id = ANY(${ids}) AND status IN ('listed', 'held'))
       OR (held_by_order_id IN (${pendingOfUsers}) AND status = 'held')
    ORDER BY id ASC FOR UPDATE
  `);
  await tdb.execute(sql`SELECT id FROM waitlist_entries WHERE user_id = ANY(${ids}) ORDER BY id ASC FOR UPDATE`);
  await tdb.execute(sql`SELECT id FROM lottery_entries WHERE user_id = ANY(${ids}) ORDER BY id ASC FOR UPDATE`);
}

export async function lockRowsOfUsers(tdb: Db, userIds: readonly string[]): Promise<void> {
  const ids = sql`${sql.param([...userIds])}::text[]`;
  const pendingOfUsers = sql`SELECT id FROM orders WHERE user_id = ANY(${ids}) AND status = 'pending'`;
  const ticketsOfUsers = sql`
    SELECT id FROM tickets WHERE holder_id = ANY(${ids})
    UNION SELECT ticket_id FROM ticket_transfers
      WHERE (from_user_id = ANY(${ids}) AND status = 'pending')
         OR (to_user_id = ANY(${ids}) AND status IN ('pending', 'accepted'))
    UNION SELECT ticket_id FROM resale_listings
      WHERE (seller_user_id = ANY(${ids}) AND status IN ('listed', 'held'))
         OR (held_by_order_id IN (${pendingOfUsers}) AND status = 'held')
  `;
  await tdb.execute(sql`
    SELECT id FROM orders
    WHERE user_id = ANY(${ids})
      OR id IN (SELECT order_id FROM tickets WHERE id IN (${ticketsOfUsers}))
      OR id IN (SELECT order_id FROM seat_claims WHERE user_id = ANY(${ids}))
      OR id IN (SELECT seller_order_id FROM resale_listings
        WHERE (seller_user_id = ANY(${ids}) AND status IN ('listed', 'held'))
           OR (held_by_order_id IN (${pendingOfUsers}) AND status = 'held'))
    ORDER BY id ASC FOR UPDATE
  `);
  await tdb.execute(sql`
    SELECT p.id FROM payments p JOIN orders o ON o.id = p.order_id
    WHERE o.user_id = ANY(${ids}) AND o.status = 'pending' AND p.status = 'open'
    ORDER BY p.id ASC FOR UPDATE OF p
  `);
  await tdb.execute(sql`
    SELECT id FROM seats WHERE id IN (
      SELECT oi.seat_id FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.user_id = ANY(${ids}) AND o.status = 'pending'
      UNION SELECT seat_id FROM seat_claims WHERE user_id = ANY(${ids}) AND state = 'waitlist_held'
    ) ORDER BY id ASC FOR NO KEY UPDATE
  `);
  await tdb.execute(sql`
    SELECT race_day_id, seat_id FROM seat_claims
    WHERE user_id = ANY(${ids}) OR order_id IN (${pendingOfUsers})
    ORDER BY race_day_id ASC, seat_id ASC FOR UPDATE
  `);
  await lockUserTicketsAndSecondary(tdb, ids, pendingOfUsers, ticketsOfUsers);
}
