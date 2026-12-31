import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { orders, outbox, payments } from '@/db/schema';
import { RollbackError, persistHoldOrder, readTaxRateBps, type PersistHoldInput } from './hold-persist';
import { checkOrderRateLimit, countUserDayTickets, loadStandPrices } from './hold-tx-queries';
import {
  buildPendingOrderContext,
  lockRaceDaysForShare,
  MAX_PENDING_CONTEXT_RETRIES,
  pendingOrderContextMatches,
  preReadPendingOrderContext,
  type LockedRaceDay,
  type PendingOrderContext,
} from './hold-tx-days';
import { deleteHeldClaimsAndEnqueueWaitlist } from './waitlist-guard';
import {
  buildResaleReleaseInstruction,
  lockPendingResaleForRelease,
  releasePendingResaleListingWrite,
  resolvePendingResaleReleaseTarget,
  type LockedPendingResale,
  type ResaleReleaseInstruction,
  type ResaleReleaseTarget,
} from './resale-release';
import type { BookingLimits, HoldError, SeatType, StandCode } from './types';

export {
  buildResaleReleaseInstruction,
  checkOrderRateLimit,
  countUserDayTickets,
  loadStandPrices,
  lockPendingResaleForRelease,
  lockRaceDaysForShare,
  MAX_PENDING_CONTEXT_RETRIES,
  pendingOrderContextMatches,
  persistHoldOrder,
  preReadPendingOrderContext,
  readTaxRateBps,
  releasePendingResaleListingWrite,
  resolvePendingResaleReleaseTarget,
  RollbackError,
  type LockedPendingResale,
  type LockedRaceDay,
  type PendingOrderContext,
  type PersistHoldInput,
  type ResaleReleaseInstruction,
  type ResaleReleaseTarget,
};

export async function readClockTimestamp(tx: Db): Promise<Date> {
  const rows = await queryRows<{ now: Date | string }>(tx, sql`SELECT clock_timestamp() AS now`);
  return new Date(rows[0]!.now);
}

export async function lockRaceDayForShare(tx: Db, raceDayId: number): Promise<LockedRaceDay | null> {
  const locked = await lockRaceDaysForShare(tx, [raceDayId]);
  return locked.get(raceDayId) ?? null;
}

export async function lockUserForHold(tx: Db, userId: string): Promise<boolean> {
  const rows = await queryRows<{ email_verified: boolean }>(
    tx,
    sql`SELECT email_verified FROM users WHERE id = ${userId} FOR UPDATE`,
  );
  return rows[0]?.email_verified === true;
}

export async function lockPendingOrder(
  tx: Db,
  userId: string,
): Promise<{
  id: number;
  expiresAt: Date;
  isDemo: boolean;
  resaleListingId: number | null;
  seatIds: number[];
  context: PendingOrderContext;
} | null> {
  const rows = await queryRows<{
    id: number; race_day_id: number; expires_at: Date | string; is_demo: boolean; resale_listing_id: number | null;
  }>(
    tx,
    sql`SELECT id, race_day_id, expires_at, is_demo, resale_listing_id FROM orders WHERE user_id = ${userId} AND status = 'pending' FOR UPDATE`,
  );
  const row = rows[0];
  if (!row) return null;
  const orderId = Number(row.id);
  const resaleListingId = row.resale_listing_id === null ? null : Number(row.resale_listing_id);
  const itemRows = await queryRows<{ race_day_id: number; seat_id: number }>(
    tx,
    sql`SELECT race_day_id, seat_id FROM order_items WHERE order_id = ${orderId}`,
  );
  const ticketIds =
    resaleListingId !== null
      ? (await queryRows<{ ticket_id: number }>(tx, sql`SELECT ticket_id FROM resale_listings WHERE id = ${resaleListingId}`)).map((r) => Number(r.ticket_id))
      : [];
  const context = buildPendingOrderContext({
    orderId,
    orderRaceDayId: Number(row.race_day_id),
    itemRaceDayIds: itemRows.map((r) => Number(r.race_day_id)),
    itemSeatIds: itemRows.map((r) => Number(r.seat_id)),
    ticketIds,
    resaleListingId,
  });
  return {
    id: orderId,
    expiresAt: new Date(row.expires_at),
    isDemo: row.is_demo === true,
    resaleListingId,
    seatIds: context.seatIds,
    context,
  };
}

/** Step 10 of the lock order: the seats an order is holding, in one fixed order. */
export async function lockHeldClaimsInOrder(tx: Db, orderId: number): Promise<void> {
  await tx.execute(sql`
    SELECT race_day_id, seat_id FROM seat_claims
    WHERE order_id = ${orderId} AND state = 'held'
    ORDER BY race_day_id, seat_id
    FOR UPDATE
  `);
}

export async function lockSeatsInOrder(
  tx: Db,
  seatIds: readonly number[],
): Promise<
  Array<{ id: number; standId: number; standCode: StandCode; row: string; number: number; type: SeatType }>
> {
  const sortedUnique = [...new Set(seatIds)].sort((a, b) => a - b);
  if (sortedUnique.length === 0) return [];
  const idList = sql.join(sortedUnique.map((id) => sql`${id}::int`), sql`, `);
  const rows = await queryRows<{
    id: number;
    stand_id: number;
    stand_code: StandCode;
    row: string;
    number: number;
    type: SeatType;
  }>(
    tx,
    sql`
      SELECT s.id, s.stand_id, st.code AS stand_code, s.row, s.number, s.type
      FROM seats s
      JOIN stands st ON st.id = s.stand_id
      WHERE s.id IN (${idList})
      ORDER BY s.id
      FOR NO KEY UPDATE OF s
    `,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    standId: Number(r.stand_id),
    standCode: r.stand_code,
    row: r.row,
    number: Number(r.number),
    type: r.type,
  }));
}

export function evaluateRaceDayOpen(
  day: LockedRaceDay | null,
  now: Date,
  limits: BookingLimits,
): 'OPEN' | 'NOT_FOUND' | 'CLOSED' {
  if (!day) return 'NOT_FOUND';
  if (day.status !== 'on_sale') return 'CLOSED';
  const cutoffMs = day.firstRaceAt.getTime() - limits.salesCloseMinutes * 60_000;
  return cutoffMs > now.getTime() ? 'OPEN' : 'CLOSED';
}

export function evaluateHeldOrderRaceDay(
  day: LockedRaceDay | null,
  now: Date,
): 'OPEN' | 'NOT_FOUND' | 'CLOSED' {
  if (!day) return 'NOT_FOUND';
  if (day.status !== 'on_sale') return 'CLOSED';
  return day.firstRaceAt.getTime() > now.getTime() ? 'OPEN' : 'CLOSED';
}

export async function checkRaceDayOpen(
  tx: Db,
  raceDayId: number,
  now: Date,
  limits: BookingLimits,
): Promise<'OPEN' | 'NOT_FOUND' | 'CLOSED'> {
  return evaluateRaceDayOpen(await lockRaceDayForShare(tx, raceDayId), now, limits);
}

export function assertRaceDayOpen(status: 'OPEN' | 'NOT_FOUND' | 'CLOSED'): void {
  if (status === 'NOT_FOUND') {
    throw new RollbackError<HoldError>({ code: 'INVALID_SELECTION' });
  }
  if (status === 'CLOSED') {
    throw new RollbackError<HoldError>({ code: 'SALES_CLOSED' });
  }
}

export interface LockedOpenPayment {
  id: number;
  gateway: 'stripe' | 'simulator';
  gatewayRef: string;
}

export async function lockOpenPaymentsForOrder(
  tx: Db,
  orderId: number,
): Promise<LockedOpenPayment[]> {
  const rows = await queryRows<{
    id: number;
    gateway: 'stripe' | 'simulator';
    gateway_ref: string;
  }>(
    tx,
    sql`SELECT id, gateway, gateway_ref FROM payments WHERE order_id = ${orderId} AND status = 'open' ORDER BY id FOR UPDATE`,
  );
  return rows.map((p) => ({
    id: Number(p.id),
    gateway: p.gateway,
    gatewayRef: p.gateway_ref,
  }));
}

export async function releaseLockedPendingOrder(
  tx: Db,
  pending: { id: number; expiresAt: Date; isDemo?: boolean } | null,
  now: Date,
  openPayments: readonly LockedOpenPayment[],
  opts?: { reason?: string; resaleRelease?: ResaleReleaseInstruction },
): Promise<void> {
  if (!pending) return;
  for (const payment of openPayments) {
    await tx.update(payments).set({ status: 'expired' }).where(eq(payments.id, payment.id));
    await tx
      .insert(outbox)
      .values({
        kind: 'expire_payment',
        payload: { paymentId: payment.id, gateway: payment.gateway, gatewayRef: payment.gatewayRef },
        dedupeKey: `expire_payment:${payment.id}`,
      })
      .onConflictDoNothing({ target: outbox.dedupeKey });
  }
  await deleteHeldClaimsAndEnqueueWaitlist(tx, pending.id, {
    reason: opts?.reason ?? 'hold_replace',
    refId: pending.id,
    isDemo: pending.isDemo === true,
  });
  const nextStatus = pending.expiresAt.getTime() <= now.getTime() ? 'expired' : 'cancelled';
  await tx.update(orders).set({ status: nextStatus }).where(eq(orders.id, pending.id));
  if (opts?.resaleRelease) {
    await releasePendingResaleListingWrite(tx, pending.id, opts.resaleRelease.listingId, opts.resaleRelease.target, now);
  }
}
