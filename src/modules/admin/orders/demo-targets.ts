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
        (SELECT o.is_demo FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.id::text = ob.payload->>'paymentId'),
        (SELECT o.is_demo FROM tickets t JOIN orders o ON o.id = t.order_id WHERE t.id::text = ob.payload->>'ticketId'),
        (SELECT o.is_demo FROM ticket_transfers tt JOIN tickets t ON t.id = tt.ticket_id JOIN orders o ON o.id = t.order_id WHERE tt.id::text = ob.payload->>'transferId'),
        (SELECT we.is_demo FROM waitlist_entries we WHERE ob.kind IN ('waitlist_offer_mail', 'waitlist_skipped_mail', 'waitlist_cancelled_mail') AND we.id::text = ob.payload->>'entryId'),
        (SELECT le.is_demo FROM lottery_entries le WHERE ob.kind IN ('ballot_won_mail', 'ballot_lost_mail', 'ballot_expired_mail') AND le.id::text = ob.payload->>'entryId'),
        (SELECT rl.is_demo FROM resale_listings rl WHERE ob.kind = 'resale_sold_mail' AND rl.id::text = ob.payload->>'listingId'),
        (CASE WHEN ob.kind = 'advance_waitlist' THEN (ob.payload->>'isDemo') = 'true' ELSE NULL END),
        (CASE WHEN ob.kind = 'dispatch_race_alerts' THEN (ob.payload->>'actorIsDemo') = 'true' ELSE NULL END),
        (CASE WHEN ob.kind = 'race_alert_mail' THEN (
          EXISTS (SELECT 1 FROM users u WHERE u.id = ob.payload->>'userId' AND u.is_demo = true)
          OR (NOT EXISTS (SELECT 1 FROM users u WHERE u.id = ob.payload->>'userId') AND (ob.payload->>'actorIsDemo') = 'true')
        ) ELSE NULL END)
      ) AS is_demo
      FROM outbox ob WHERE ob.id = ${jobId}
    `,
  );
  return row?.is_demo === true;
}
