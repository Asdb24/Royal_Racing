import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import type { LockedRaceDay, PendingOrderContext } from './hold-tx-days';
import type { BookingLimits } from './types';

export type ResaleReleaseTarget = 'listed' | 'expired' | 'cancelled_by_system';

export interface ResaleReleaseInstruction {
  listingId: number;
  target: ResaleReleaseTarget;
}

export interface LockedPendingResale {
  listingId: number;
  ticketId: number;
  raceDayId: number;
  sellerUserId: string | null;
  ticketStatus: string;
  listingStatus: string;
  heldByOrderId: number | null;
  isDemo: boolean;
}

function isRaceDayOpen(day: LockedRaceDay | null | undefined, now: Date, limits: BookingLimits): boolean {
  if (!day || day.status !== 'on_sale') return false;
  return day.firstRaceAt.getTime() - limits.salesCloseMinutes * 60_000 > now.getTime();
}

/**
 * Caller must already hold canonical locks through step 10 (seat_claims), or steps 5..10 when no
 * race_day lock is taken. Locks step 11 (tickets) and step 13 (resale_listings).
 */
export async function lockPendingResaleForRelease(
  tdb: Db,
  pending: { id: number; context: PendingOrderContext } | null,
): Promise<LockedPendingResale | null> {
  if (!pending || pending.context.resaleListingId === null) return null;
  const ticketIds = [...new Set(pending.context.ticketIds)].sort((a, b) => a - b);
  let ticketStatus = 'cancelled';
  if (ticketIds.length > 0) {
    const tRows = await queryRows<{ id: number; status: string }>(
      tdb,
      sql`SELECT id, status FROM tickets WHERE id = ANY(${sql.param(ticketIds)}::int[]) ORDER BY id ASC FOR UPDATE`,
    );
    ticketStatus = tRows[0]?.status ?? 'cancelled';
  }
  const [rl] = await queryRows<{
    id: number;
    ticket_id: number;
    race_day_id: number;
    seller_user_id: string | null;
    status: string;
    held_by_order_id: number | null;
    is_demo: boolean;
  }>(
    tdb,
    sql`
      SELECT id, ticket_id, race_day_id, seller_user_id, status, held_by_order_id, is_demo
      FROM resale_listings
      WHERE id = ${pending.context.resaleListingId}
      FOR UPDATE
    `,
  );
  if (!rl) return null;
  if (ticketIds.includes(Number(rl.ticket_id))) {
    const [tRow] = await queryRows<{ status: string }>(
      tdb,
      sql`SELECT status FROM tickets WHERE id = ${Number(rl.ticket_id)}`,
    );
    ticketStatus = tRow?.status ?? ticketStatus;
  }
  return {
    listingId: Number(rl.id),
    ticketId: Number(rl.ticket_id),
    raceDayId: Number(rl.race_day_id),
    sellerUserId: rl.seller_user_id,
    ticketStatus,
    listingStatus: rl.status,
    heldByOrderId: rl.held_by_order_id === null ? null : Number(rl.held_by_order_id),
    isDemo: rl.is_demo === true,
  };
}

export function resolvePendingResaleReleaseTarget(
  lockedResale: LockedPendingResale,
  lockedDay: LockedRaceDay | null | undefined,
  now: Date,
  limits: BookingLimits,
): ResaleReleaseTarget {
  if (
    !lockedDay ||
    lockedDay.status === 'cancelled' ||
    lockedResale.sellerUserId === null ||
    lockedResale.ticketStatus !== 'valid'
  ) {
    return 'cancelled_by_system';
  }
  return isRaceDayOpen(lockedDay, now, limits) ? 'listed' : 'expired';
}

export function buildResaleReleaseInstruction(
  lockedResale: LockedPendingResale | null,
  lockedDays: ReadonlyMap<number, LockedRaceDay>,
  now: Date,
  limits: BookingLimits,
): ResaleReleaseInstruction | undefined {
  if (!lockedResale) return undefined;
  return {
    listingId: lockedResale.listingId,
    target: resolvePendingResaleReleaseTarget(
      lockedResale,
      lockedDays.get(lockedResale.raceDayId),
      now,
      limits,
    ),
  };
}

/** Pure write: caller holds step 13 lock on resale_listings. */
export async function releasePendingResaleListingWrite(
  tdb: Db,
  orderId: number,
  listingId: number,
  target: ResaleReleaseTarget,
  now: Date,
): Promise<void> {
  if (target === 'listed') {
    await tdb.execute(sql`
      UPDATE resale_listings
      SET status = 'listed'::resale_listing_status,
          held_by_order_id = NULL,
          hold_expires_at = NULL
      WHERE id = ${listingId}
        AND status = 'held'
        AND held_by_order_id = ${orderId}
    `);
    return;
  }
  await tdb.execute(sql`
    UPDATE resale_listings
    SET status = ${target}::resale_listing_status,
        held_by_order_id = NULL,
        hold_expires_at = NULL,
        resolved_at = ${now.toISOString()}::timestamptz
    WHERE id = ${listingId}
      AND status = 'held'
      AND held_by_order_id = ${orderId}
  `);
}
