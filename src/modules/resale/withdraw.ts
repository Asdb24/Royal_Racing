import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { checkDemoResaleAction } from '@/modules/demo';
import { enqueue } from '@/modules/outbox';
import type { ResaleError, ResaleResult, WithdrawResaleListingInput, WithdrawnResaleListingValue } from './types';

const MAX_RETRIES = 3;

class WithdrawRollback extends Error {
  readonly code: ResaleError | 'HELD_ORDER_CHANGED';
  constructor(code: ResaleError | 'HELD_ORDER_CHANGED') {
    super(code);
    this.code = code;
  }
}

interface WithdrawPreRead {
  id: number;
  ticketId: number;
  sellerOrderId: number;
  raceDayId: number;
  seatId: number;
  sellerUserId: string | null;
  heldByOrderId: number | null;
  heldBuyerUserId: string | null;
  isDemo: boolean;
}

async function preReadWithdraw(db: Db, listingId: number): Promise<WithdrawPreRead | null> {
  const [r] = await queryRows<{
    id: number; ticket_id: number; seller_order_id: number; race_day_id: number; seat_id: number;
    seller_user_id: string | null; held_by_order_id: number | null; held_buyer_id: string | null; is_demo: boolean;
  }>(
    db,
    sql`
      SELECT rl.id, rl.ticket_id, rl.seller_order_id, rl.race_day_id, rl.seat_id,
        rl.seller_user_id, rl.held_by_order_id, ho.user_id AS held_buyer_id, rl.is_demo
      FROM resale_listings rl
      LEFT JOIN orders ho ON ho.id = rl.held_by_order_id
      WHERE rl.id = ${listingId}
    `,
  );
  if (!r) return null;
  return {
    id: Number(r.id), ticketId: Number(r.ticket_id), sellerOrderId: Number(r.seller_order_id),
    raceDayId: Number(r.race_day_id), seatId: Number(r.seat_id), sellerUserId: r.seller_user_id,
    heldByOrderId: r.held_by_order_id === null ? null : Number(r.held_by_order_id),
    heldBuyerUserId: r.held_buyer_id, isDemo: Boolean(r.is_demo),
  };
}

async function expireHeldOrderOnWithdraw(
  tdb: Db,
  currentHeldId: number | null,
  lockedOrders: ReadonlyArray<{ id: number; status: string }>,
  openPayments: ReadonlyArray<{ id: number; gateway: 'stripe' | 'simulator'; gateway_ref: string }>,
): Promise<void> {
  const heldOrder = lockedOrders.find((o) => Number(o.id) === currentHeldId);
  if (!heldOrder || heldOrder.status !== 'pending') return;
  for (const p of openPayments) {
    await tdb.execute(sql`UPDATE payments SET status = 'expired'::payment_status WHERE id = ${Number(p.id)}`);
    await enqueue(tdb, { kind: 'expire_payment', payload: { paymentId: Number(p.id), gateway: p.gateway, gatewayRef: p.gateway_ref }, dedupeKey: `expire_payment:${Number(p.id)}` });
  }
  await tdb.execute(sql`UPDATE orders SET status = 'expired'::order_status WHERE id = ${currentHeldId}`);
}

async function lockAndWithdrawTx(tdb: Db, pre: WithdrawPreRead, actorId: string): Promise<WithdrawnResaleListingValue> {
  // Canonical lock order: 1 race_days -> 5 users -> 6 orders -> 7 payments -> 9 seats -> 10 seat_claims -> 11 tickets -> 13 resale_listings
  await tdb.execute(sql`SELECT id FROM race_days WHERE id = ${pre.raceDayId} FOR SHARE`);
  const userIds = [...new Set([actorId, ...(pre.heldBuyerUserId ? [pre.heldBuyerUserId] : [])])].sort();
  const userRows = await queryRows<{ id: string; is_demo: boolean }>(tdb, sql`SELECT id, is_demo FROM users WHERE id = ANY(${sql.param(userIds)}::text[]) ORDER BY id ASC FOR UPDATE`);
  const actor = userRows.find((u) => u.id === actorId);
  if (!actor) throw new WithdrawRollback('FORBIDDEN');
  const orderIds = [...new Set([pre.sellerOrderId, ...(pre.heldByOrderId ? [pre.heldByOrderId] : [])])].sort((a, b) => a - b);
  const lockedOrders = await queryRows<{ id: number; status: string }>(tdb, sql`SELECT id, status FROM orders WHERE id = ANY(${sql.param(orderIds)}::int[]) ORDER BY id ASC FOR UPDATE`);
  const openPayments = pre.heldByOrderId !== null
    ? await queryRows<{ id: number; gateway: 'stripe' | 'simulator'; gateway_ref: string }>(tdb, sql`SELECT id, gateway, gateway_ref FROM payments WHERE order_id = ${pre.heldByOrderId} AND status = 'open' ORDER BY id ASC FOR UPDATE`)
    : [];
  await tdb.execute(sql`SELECT id FROM seats WHERE id = ${pre.seatId} FOR NO KEY UPDATE`);
  if (pre.heldByOrderId !== null) await tdb.execute(sql`SELECT race_day_id, seat_id FROM seat_claims WHERE order_id = ${pre.heldByOrderId} AND state = 'held' ORDER BY race_day_id, seat_id FOR UPDATE`);
  await tdb.execute(sql`SELECT id FROM tickets WHERE id = ${pre.ticketId} FOR UPDATE`);
  const [listing] = await queryRows<{ status: string; seller_user_id: string | null; held_by_order_id: number | null; hold_expires_at: Date | string | null; is_demo: boolean }>(
    tdb, sql`SELECT status, seller_user_id, held_by_order_id, hold_expires_at, is_demo FROM resale_listings WHERE id = ${pre.id} FOR UPDATE`,
  );
  const now = new Date((await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  if (!listing) throw new WithdrawRollback('NOT_FOUND');
  if (checkDemoResaleAction({ isDemo: Boolean(actor.is_demo) }, 'withdrawResaleListing', { targetIsDemo: Boolean(listing.is_demo) }) !== 'ALLOW' || listing.seller_user_id !== actorId) {
    throw new WithdrawRollback('FORBIDDEN');
  }
  if (listing.status === 'held') {
    const expiresMs = listing.hold_expires_at ? new Date(listing.hold_expires_at).getTime() : 0;
    if (expiresMs > now.getTime()) throw new WithdrawRollback('LISTING_CURRENTLY_HELD');
    const currentHeldId = listing.held_by_order_id === null ? null : Number(listing.held_by_order_id);
    if (currentHeldId !== pre.heldByOrderId) throw new WithdrawRollback('HELD_ORDER_CHANGED');
    await expireHeldOrderOnWithdraw(tdb, currentHeldId, lockedOrders, openPayments);
  } else if (listing.status !== 'listed') {
    throw new WithdrawRollback('LISTING_NOT_AVAILABLE');
  }
  await tdb.execute(sql`
    UPDATE resale_listings SET status = 'withdrawn'::resale_listing_status,
      held_by_order_id = NULL, hold_expires_at = NULL, resolved_at = ${now.toISOString()}::timestamptz
    WHERE id = ${pre.id}
  `);
  return { id: pre.id, status: 'withdrawn', resolvedAt: now };
}

export async function withdrawResaleListing(
  db: Db,
  input: WithdrawResaleListingInput,
): Promise<ResaleResult<WithdrawnResaleListingValue>> {
  if (!input.actorId || !isPgId(input.listingId)) return { ok: false, error: 'NOT_FOUND' };
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const pre = await preReadWithdraw(db, input.listingId);
    if (!pre) return { ok: false, error: 'NOT_FOUND' };
    try {
      const value = await db.transaction((tx) => lockAndWithdrawTx(tx as unknown as Db, pre, input.actorId));
      return { ok: true, value };
    } catch (err) {
      if (err instanceof WithdrawRollback) {
        if (err.code === 'HELD_ORDER_CHANGED') {
          if (attempt < MAX_RETRIES) continue;
          return { ok: false, error: 'LISTING_CURRENTLY_HELD' };
        }
        return { ok: false, error: err.code };
      }
      throw err;
    }
  }
  return { ok: false, error: 'LISTING_CURRENTLY_HELD' };
}
