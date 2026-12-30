import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { evaluateRaceDayOpen, getLimits, type LockedRaceDay } from '@/modules/booking';
import { enqueue } from '@/modules/outbox';

interface CandidateRow {
  id: number;
  held_by_order_id: number | null;
}

async function lockListingForExpiry(tdb: Db, candidateId: number, preReadHeldByOrderId: number | null) {
  const [ref] = await queryRows<{ race_day_id: number; seat_id: number; ticket_id: number; held_buyer_id: string | null }>(
    tdb,
    sql`
      SELECT rl.race_day_id, rl.seat_id, rl.ticket_id, ho.user_id AS held_buyer_id
      FROM resale_listings rl LEFT JOIN orders ho ON ho.id = ${preReadHeldByOrderId}::int
      WHERE rl.id = ${candidateId}
    `,
  );
  if (!ref) return null;
  // Canonical lock order: 1 race_days -> 5 users -> 6 orders -> 7 payments -> 9 seats -> 10 seat_claims -> 11 tickets -> 13 resale_listings
  const [dayRow] = await queryRows<{ status: LockedRaceDay['status']; first_race_at: Date | string }>(
    tdb, sql`SELECT status, first_race_at FROM race_days WHERE id = ${Number(ref.race_day_id)} FOR SHARE`,
  );
  if (ref.held_buyer_id) await tdb.execute(sql`SELECT id FROM users WHERE id = ${ref.held_buyer_id} FOR UPDATE`);
  const heldOrder = preReadHeldByOrderId !== null
    ? (await queryRows<{ id: number; status: string }>(tdb, sql`SELECT id, status FROM orders WHERE id = ${preReadHeldByOrderId} FOR UPDATE`))[0] ?? null
    : null;
  const openPayments = heldOrder && heldOrder.status === 'pending'
    ? await queryRows<{ id: number; gateway: 'stripe' | 'simulator'; gateway_ref: string }>(
        tdb, sql`SELECT id, gateway, gateway_ref FROM payments WHERE order_id = ${preReadHeldByOrderId} AND status = 'open' ORDER BY id ASC FOR UPDATE`,
      )
    : [];
  await tdb.execute(sql`SELECT id FROM seats WHERE id = ${Number(ref.seat_id)} FOR NO KEY UPDATE`);
  if (preReadHeldByOrderId !== null) {
    await tdb.execute(sql`SELECT race_day_id, seat_id FROM seat_claims WHERE order_id = ${preReadHeldByOrderId} AND state = 'held' ORDER BY race_day_id, seat_id FOR UPDATE`);
  }
  const [ticket] = await queryRows<{ status: string }>(tdb, sql`SELECT status FROM tickets WHERE id = ${Number(ref.ticket_id)} FOR UPDATE`);
  const [listing] = await queryRows<{ status: string; seller_user_id: string | null; held_by_order_id: number | null; hold_expires_at: Date | string | null }>(
    tdb, sql`SELECT status, seller_user_id, held_by_order_id, hold_expires_at FROM resale_listings WHERE id = ${candidateId} FOR UPDATE`,
  );
  const [clockRow] = await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`);
  return { dayRow, heldOrder, openPayments, ticket, listing, now: new Date(clockRow!.now) };
}

async function lockAndResolveListingTx(
  tdb: Db,
  candidateId: number,
  preReadHeldByOrderId: number | null,
  forceCancel: boolean,
): Promise<boolean> {
  const locked = await lockListingForExpiry(tdb, candidateId, preReadHeldByOrderId);
  if (!locked || !locked.listing) return false;
  const { dayRow, heldOrder, openPayments, ticket, listing, now } = locked;
  const limits = await getLimits(tdb);
  const day: LockedRaceDay | null = dayRow ? { status: dayRow.status, firstRaceAt: new Date(dayRow.first_race_at) } : null;
  const isOpen = evaluateRaceDayOpen(day, now, limits) === 'OPEN';

  // Post-lock guards: 1) active, 2) held_by_order_id unchanged, 3) still eligible after clock_timestamp()
  if (listing.status !== 'listed' && listing.status !== 'held') return false;
  const curHeldId = listing.held_by_order_id === null ? null : Number(listing.held_by_order_id);
  if (listing.status === 'held' && curHeldId !== preReadHeldByOrderId) return false;
  const holdExpired = listing.status === 'held' && (!listing.hold_expires_at || new Date(listing.hold_expires_at).getTime() <= now.getTime());
  const heldNotPending = listing.status === 'held' && (!heldOrder || heldOrder.status !== 'pending');
  const shouldAct = forceCancel
    ? day?.status === 'cancelled'
    : listing.status === 'listed'
      ? (!isOpen || ticket?.status !== 'valid' || !listing.seller_user_id)
      : (holdExpired || heldNotPending || !isOpen || ticket?.status !== 'valid' || !listing.seller_user_id);
  if (!shouldAct) return false;

  if (heldOrder && heldOrder.status === 'pending') {
    for (const p of openPayments) {
      await tdb.execute(sql`UPDATE payments SET status = 'expired'::payment_status WHERE id = ${Number(p.id)}`);
      await enqueue(tdb, { kind: 'expire_payment', payload: { paymentId: Number(p.id), gateway: p.gateway, gatewayRef: p.gateway_ref }, dedupeKey: `expire_payment:${Number(p.id)}` });
    }
    await tdb.execute(sql`UPDATE orders SET status = 'expired'::order_status WHERE id = ${Number(heldOrder.id)}`);
  }
  const nextStatus = forceCancel || day?.status === 'cancelled' || !listing.seller_user_id || ticket?.status !== 'valid'
    ? 'cancelled_by_system' : !isOpen ? 'expired' : 'listed';
  if (nextStatus === 'listed') {
    await tdb.execute(sql`UPDATE resale_listings SET status = 'listed'::resale_listing_status, held_by_order_id = NULL, hold_expires_at = NULL WHERE id = ${candidateId}`);
  } else {
    await tdb.execute(sql`UPDATE resale_listings SET status = ${nextStatus}::resale_listing_status, held_by_order_id = NULL, hold_expires_at = NULL, resolved_at = ${now.toISOString()}::timestamptz WHERE id = ${candidateId}`);
  }
  return true;
}

/** One listing that cannot be closed must not hold up the others or the jobs that run after this one. */
async function resolveEach(db: Db, candidates: readonly CandidateRow[], forceCancel: boolean): Promise<number> {
  let count = 0;
  for (const row of candidates) {
    const listingId = Number(row.id);
    const heldByOrderId = row.held_by_order_id === null ? null : Number(row.held_by_order_id);
    try {
      if (await db.transaction((tx) => lockAndResolveListingTx(tx as unknown as Db, listingId, heldByOrderId, forceCancel))) count++;
    } catch (err) {
      console.error(`closing resale listing ${listingId} failed:`, err instanceof Error ? err.name : 'UnknownError');
    }
  }
  return count;
}

export async function expireResaleListings(db: Db, limit = 100): Promise<number> {
  const limits = await getLimits(db);
  const candidates = await queryRows<CandidateRow>(
    db,
    sql`
      SELECT rl.id, rl.held_by_order_id
      FROM resale_listings rl
      JOIN race_days rd ON rd.id = rl.race_day_id
      JOIN tickets t ON t.id = rl.ticket_id
      LEFT JOIN orders o ON o.id = rl.held_by_order_id
      WHERE (
        rl.status = 'listed'
        AND (
          rd.status <> 'on_sale'
          OR rd.first_race_at - make_interval(mins => ${limits.salesCloseMinutes}) <= clock_timestamp()
          OR t.status <> 'valid'
          OR rl.seller_user_id IS NULL
        )
      ) OR (
        rl.status = 'held'
        AND (
          rl.hold_expires_at <= clock_timestamp()
          OR o.id IS NULL
          OR o.status <> 'pending'
          OR rd.status <> 'on_sale'
          OR rd.first_race_at - make_interval(mins => ${limits.salesCloseMinutes}) <= clock_timestamp()
          OR t.status <> 'valid'
          OR rl.seller_user_id IS NULL
        )
      )
      ORDER BY rl.id ASC
      LIMIT ${limit}
    `,
  );
  return resolveEach(db, candidates, false);
}

export async function cancelResaleListingsForRaceDay(db: Db, raceDayId: number): Promise<number> {
  const candidates = await queryRows<CandidateRow>(
    db,
    sql`
      SELECT id, held_by_order_id FROM resale_listings
      WHERE race_day_id = ${raceDayId} AND status IN ('listed', 'held')
      ORDER BY id ASC
    `,
  );
  return resolveEach(db, candidates, true);
}
