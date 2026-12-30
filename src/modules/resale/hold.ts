import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import {
  buildResaleReleaseInstruction,
  checkOrderRateLimit,
  countUserDayTickets,
  evaluateRaceDayOpen,
  lockOpenPaymentsForOrder,
  lockPendingOrder,
  lockRaceDaysForShare,
  lockSeatsInOrder,
  MAX_PENDING_CONTEXT_RETRIES,
  pendingOrderContextMatches,
  preReadPendingOrderContext,
  readClockTimestamp,
  releaseLockedPendingOrder,
  type LockedPendingResale,
  type LockedRaceDay,
  type PendingOrderContext,
} from '@/modules/booking/hold-tx';
import { getLimits, type Currency } from '@/modules/booking';
import { checkDemoResaleAction } from '@/modules/demo';
import { expirePrevHeldOrder, insertResaleHoldOrder, loadHeldResaleOrder } from './hold-persist';
import type { HoldResaleListingInput, HoldResaleListingValue, ResaleError, ResaleResult } from './types';

class HoldResaleRollback extends Error {
  readonly code: ResaleError | 'PENDING_CONTEXT_CHANGED' | 'HELD_ORDER_CHANGED';
  constructor(code: ResaleError | 'PENDING_CONTEXT_CHANGED' | 'HELD_ORDER_CHANGED') {
    super(code);
    this.code = code;
  }
}

interface ListingPreRead {
  id: number; raceDayId: number; seatId: number; standId: number; ticketId: number;
  sellerOrderId: number; sellerUserId: string | null;
  heldByOrderId: number | null; heldBuyerId: string | null; isDemo: boolean;
}

async function preReadListing(db: Db, listingId: number): Promise<ListingPreRead | null> {
  const [r] = await queryRows<{
    id: number; race_day_id: number; seat_id: number; stand_id: number; ticket_id: number;
    seller_order_id: number; seller_user_id: string | null;
    held_by_order_id: number | null; held_buyer_id: string | null; is_demo: boolean;
  }>(db, sql`
    SELECT rl.id, rl.race_day_id, rl.seat_id, rl.stand_id, rl.ticket_id,
      rl.seller_order_id, rl.seller_user_id, rl.held_by_order_id, ho.user_id AS held_buyer_id, rl.is_demo
    FROM resale_listings rl LEFT JOIN orders ho ON ho.id = rl.held_by_order_id WHERE rl.id = ${listingId}
  `);
  if (!r) return null;
  return {
    id: Number(r.id), raceDayId: Number(r.race_day_id), seatId: Number(r.seat_id), standId: Number(r.stand_id),
    ticketId: Number(r.ticket_id), sellerOrderId: Number(r.seller_order_id), sellerUserId: r.seller_user_id,
    heldByOrderId: r.held_by_order_id === null ? null : Number(r.held_by_order_id),
    heldBuyerId: r.held_buyer_id, isDemo: Boolean(r.is_demo),
  };
}

async function lockHoldResaleContext(tdb: Db, pre: ListingPreRead, input: HoldResaleListingInput, pendingCtx: PendingOrderContext | null) {
  // Canonical lock order: 1 race_days -> 5 users -> 6 orders -> 7 payments -> 9 seats -> 10 seat_claims -> 11 tickets -> 13 resale_listings
  const lockedDays = await lockRaceDaysForShare(tdb, [pre.raceDayId, ...(pendingCtx?.raceDayIds ?? [])]);
  const userIds = [...new Set([input.buyerId, ...(pre.heldBuyerId ? [pre.heldBuyerId] : [])])].sort();
  const userRows = await queryRows<{ id: string; email_verified: boolean; is_demo: boolean }>(
    tdb, sql`SELECT id, email_verified, is_demo FROM users WHERE id = ANY(${sql.param(userIds)}::text[]) ORDER BY id ASC FOR UPDATE`,
  );
  const buyer = userRows.find((u) => u.id === input.buyerId);
  if (!buyer) throw new HoldResaleRollback('FORBIDDEN');
  const orderIdsToLock = [...new Set([...(pendingCtx ? [pendingCtx.orderId] : []), ...(pre.heldByOrderId !== null ? [pre.heldByOrderId] : [])])].sort((a, b) => a - b);
  // Lock both known order ids and any concurrent buyer pending order in ONE ascending query.
  const orderFilter = orderIdsToLock.length > 0
    ? sql`id = ANY(${sql.param(orderIdsToLock)}::int[]) OR (user_id = ${input.buyerId} AND status = 'pending')`
    : sql`user_id = ${input.buyerId} AND status = 'pending'`;
  const lockedOrders = await queryRows<{ id: number; status: string; expires_at: Date | string; is_demo: boolean }>(
    tdb, sql`SELECT id, status, expires_at, is_demo FROM orders WHERE ${orderFilter} ORDER BY id ASC FOR UPDATE`,
  );
  const pending = await lockPendingOrder(tdb, input.buyerId);
  if (!pendingOrderContextMatches(pendingCtx, pending?.context ?? null)) throw new HoldResaleRollback('PENDING_CONTEXT_CHANGED');
  const openPaymentsByOrder = new Map<number, Awaited<ReturnType<typeof lockOpenPaymentsForOrder>>>();
  for (const oid of orderIdsToLock) openPaymentsByOrder.set(oid, await lockOpenPaymentsForOrder(tdb, oid));
  const lockedSeats = await lockSeatsInOrder(tdb, [...new Set([...(pendingCtx?.seatIds ?? []), pre.seatId])]);
  const claimFilter = pending
    ? sql`(order_id = ${pending.id} AND state = 'held') OR (race_day_id = ${pre.raceDayId} AND seat_id = ${pre.seatId})`
    : sql`race_day_id = ${pre.raceDayId} AND seat_id = ${pre.seatId}`;
  await tdb.execute(sql`SELECT race_day_id, seat_id FROM seat_claims WHERE ${claimFilter} ORDER BY race_day_id ASC, seat_id ASC FOR UPDATE`);
  const allTicketIds = [...new Set([...(pendingCtx?.ticketIds ?? []), pre.ticketId])].sort((a, b) => a - b);
  const ticketRows = await queryRows<{ id: number; status: string; holder_id: string | null }>(tdb, sql`SELECT id, status, holder_id FROM tickets WHERE id = ANY(${sql.param(allTicketIds)}::int[]) ORDER BY id ASC FOR UPDATE`);
  const allListingIds = [...new Set([pending?.context.resaleListingId ?? null, pre.id].filter((x): x is number => x !== null))].sort((a, b) => a - b);
  const listingRows = await queryRows<{ id: number; race_day_id: number; stand_id: number; seat_id: number; ticket_id: number; seller_user_id: string | null; ask_price_minor: number; currency: Currency; status: string; held_by_order_id: number | null; hold_expires_at: Date | string | null; is_demo: boolean }>(
    tdb, sql`SELECT id, race_day_id, stand_id, seat_id, ticket_id, seller_user_id, ask_price_minor, currency, status, held_by_order_id, hold_expires_at, is_demo FROM resale_listings WHERE id = ANY(${sql.param(allListingIds)}::int[]) ORDER BY id ASC FOR UPDATE`,
  );
  const listing = listingRows.find((r) => Number(r.id) === pre.id);
  const pendListingId = pending?.context.resaleListingId ?? null;
  const pendRow = pendListingId !== null && pendListingId !== pre.id ? listingRows.find((r) => Number(r.id) === pendListingId) : undefined;
  const lockedPendingResale: LockedPendingResale | null = pendRow
    ? {
        listingId: Number(pendRow.id), ticketId: Number(pendRow.ticket_id), raceDayId: Number(pendRow.race_day_id),
        sellerUserId: pendRow.seller_user_id,
        ticketStatus: ticketRows.find((t) => Number(t.id) === Number(pendRow.ticket_id))?.status ?? 'cancelled',
        listingStatus: pendRow.status,
        heldByOrderId: pendRow.held_by_order_id === null ? null : Number(pendRow.held_by_order_id),
        isDemo: Boolean(pendRow.is_demo),
      }
    : null;
  return { lockedDays, buyer, lockedOrders, pending, openPaymentsByOrder, lockedSeats, ticketRows, lockedPendingResale, listing, now: await readClockTimestamp(tdb) };
}

async function runHoldResaleTx(tdb: Db, pre: ListingPreRead, input: HoldResaleListingInput, pendingCtx: PendingOrderContext | null): Promise<HoldResaleListingValue> {
  const ctx = await lockHoldResaleContext(tdb, pre, input, pendingCtx);
  const { listing, buyer, now } = ctx;
  if (!listing) throw new HoldResaleRollback('NOT_FOUND');
  if (checkDemoResaleAction({ isDemo: Boolean(buyer.is_demo) }, 'holdResaleListing', { targetIsDemo: Boolean(listing.is_demo) }) !== 'ALLOW') throw new HoldResaleRollback('FORBIDDEN');
  if (!buyer.email_verified) throw new HoldResaleRollback('EMAIL_NOT_VERIFIED');
  if (listing.seller_user_id === input.buyerId) throw new HoldResaleRollback('SELF_PURCHASE_NOT_ALLOWED');
  const ticket = ctx.ticketRows.find((t) => Number(t.id) === Number(listing.ticket_id));
  if (!listing.seller_user_id || !ticket || ticket.status !== 'valid' || ticket.holder_id !== listing.seller_user_id) throw new HoldResaleRollback('LISTING_NOT_AVAILABLE');
  const limits = await getLimits(tdb);
  const listingDay: LockedRaceDay | undefined = ctx.lockedDays.get(Number(listing.race_day_id));
  if (evaluateRaceDayOpen(listingDay ?? null, now, limits) !== 'OPEN') throw new HoldResaleRollback('SALES_CLOSED');

  if (listing.status === 'held') {
    const curHeldId = listing.held_by_order_id === null ? null : Number(listing.held_by_order_id);
    const expiresMs = listing.hold_expires_at ? new Date(listing.hold_expires_at).getTime() : 0;
    if (ctx.pending && curHeldId === ctx.pending.id && expiresMs > now.getTime()) return { order: await loadHeldResaleOrder(tdb, ctx.pending.id), reusedExisting: true };
    if (expiresMs > now.getTime()) throw new HoldResaleRollback('LISTING_CURRENTLY_HELD');
    if (curHeldId !== pre.heldByOrderId) throw new HoldResaleRollback('HELD_ORDER_CHANGED');
    if (curHeldId !== null) await expirePrevHeldOrder(tdb, curHeldId, ctx.lockedOrders, ctx.openPaymentsByOrder);
  } else if (listing.status !== 'listed') {
    throw new HoldResaleRollback('LISTING_NOT_AVAILABLE');
  }

  if (ctx.pending && ctx.pending.id !== pre.heldByOrderId) {
    const resaleRelease = buildResaleReleaseInstruction(ctx.lockedPendingResale, ctx.lockedDays, now, limits);
    await releaseLockedPendingOrder(tdb, ctx.pending, now, ctx.openPaymentsByOrder.get(ctx.pending.id) ?? [], { resaleRelease });
  }
  if (!(await checkOrderRateLimit(tdb, input.buyerId, now))) throw new HoldResaleRollback('TOO_MANY_REQUESTS');
  if ((await countUserDayTickets(tdb, input.buyerId, Number(listing.race_day_id), now)) + 1 > limits.ticketsPerDay) throw new HoldResaleRollback('LIMIT_EXCEEDED');
  const seat = ctx.lockedSeats.find((s) => s.id === Number(listing.seat_id));
  if (!seat) throw new HoldResaleRollback('LISTING_NOT_AVAILABLE');
  const salesCloseMs = listingDay!.firstRaceAt.getTime() - limits.salesCloseMinutes * 60_000;
  const expiresAt = new Date(Math.min(now.getTime() + limits.holdMinutes * 60_000, salesCloseMs));
  return { order: await insertResaleHoldOrder(tdb, input, listing, seat, Boolean(buyer.is_demo), expiresAt, now), reusedExisting: false };
}

export async function holdResaleListing(db: Db, input: HoldResaleListingInput): Promise<ResaleResult<HoldResaleListingValue>> {
  if (!input.buyerId || !isPgId(input.listingId)) return { ok: false, error: 'NOT_FOUND' };
  for (let attempt = 1; attempt <= MAX_PENDING_CONTEXT_RETRIES; attempt++) {
    const [pre, pendingCtx] = await Promise.all([preReadListing(db, input.listingId), preReadPendingOrderContext(db, input.buyerId)]);
    if (!pre) return { ok: false, error: 'NOT_FOUND' };
    try {
      const value = await db.transaction((tx) => runHoldResaleTx(tx as unknown as Db, pre, input, pendingCtx));
      return { ok: true, value };
    } catch (err) {
      if (err instanceof HoldResaleRollback) {
        if (err.code === 'PENDING_CONTEXT_CHANGED' || err.code === 'HELD_ORDER_CHANGED') {
          if (attempt < MAX_PENDING_CONTEXT_RETRIES) continue;
          return { ok: false, error: 'TOO_MANY_REQUESTS' };
        }
        return { ok: false, error: err.code };
      }
      throw err;
    }
  }
  return { ok: false, error: 'TOO_MANY_REQUESTS' };
}
