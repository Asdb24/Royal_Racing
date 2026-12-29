import { and, eq, inArray, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { orders, outbox, payments, raceDayStands, seatClaims, stands } from '@/db/schema';
import { RollbackError, persistHoldOrder, type PersistHoldInput } from './hold-persist';
import type { BookingLimits, Currency, HoldError, SeatType, StandCode } from './types';

export { RollbackError, persistHoldOrder, type PersistHoldInput };

export const MAX_PG_INT4 = 2_147_483_647;
const RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_ORDERS_PER_MINUTE = 20;

export function isPositiveInt4(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_PG_INT4;
}

export async function readClockTimestamp(tx: Db): Promise<Date> {
  const rows = await queryRows<{ now: Date | string }>(tx, sql`SELECT clock_timestamp() AS now`);
  return new Date(rows[0]!.now);
}

export interface LockedRaceDay {
  status: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
  firstRaceAt: Date;
}

export async function lockRaceDayForShare(tx: Db, raceDayId: number): Promise<LockedRaceDay | null> {
  const rows = await queryRows<{
    status: LockedRaceDay['status'];
    first_race_at: Date | string;
  }>(
    tx,
    sql`SELECT status, first_race_at FROM race_days WHERE id = ${raceDayId} FOR SHARE`,
  );
  const row = rows[0];
  if (!row) return null;
  return {
    status: row.status,
    firstRaceAt: new Date(row.first_race_at),
  };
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
): Promise<{ id: number; expiresAt: Date; seatIds: number[] } | null> {
  const rows = await queryRows<{ id: number; expires_at: Date | string }>(
    tx,
    sql`SELECT id, expires_at FROM orders WHERE user_id = ${userId} AND status = 'pending' FOR UPDATE`,
  );
  const row = rows[0];
  if (!row) return null;
  const orderId = Number(row.id);
  const itemRows = await queryRows<{ seat_id: number }>(
    tx,
    sql`SELECT seat_id FROM order_items WHERE order_id = ${orderId}`,
  );
  return {
    id: orderId,
    expiresAt: new Date(row.expires_at),
    seatIds: itemRows.map((r) => Number(r.seat_id)),
  };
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
  pending: { id: number; expiresAt: Date } | null,
  now: Date,
  openPayments: readonly LockedOpenPayment[],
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
  await tx
    .delete(seatClaims)
    .where(and(eq(seatClaims.orderId, pending.id), eq(seatClaims.state, 'held')));
  const nextStatus = pending.expiresAt.getTime() <= now.getTime() ? 'expired' : 'cancelled';
  await tx.update(orders).set({ status: nextStatus }).where(eq(orders.id, pending.id));
}

export async function checkOrderRateLimit(tx: Db, userId: string, now: Date): Promise<boolean> {
  const since = new Date(now.getTime() - RATE_LIMIT_WINDOW_MS);
  const rows = await queryRows<{ c: number }>(
    tx,
    sql`
      SELECT count(*)::int AS c
      FROM orders
      WHERE user_id = ${userId} AND created_at > ${since.toISOString()}::timestamptz
    `,
  );
  return Number(rows[0]!.c) < MAX_ORDERS_PER_MINUTE;
}

export async function countUserDayTickets(
  tx: Db,
  userId: string,
  raceDayId: number,
  now: Date,
): Promise<number> {
  const rows = await queryRows<{ c: number }>(
    tx,
    sql`
      SELECT count(*)::int AS c
      FROM seat_claims
      WHERE user_id = ${userId}
        AND race_day_id = ${raceDayId}
        AND (state = 'sold' OR expires_at > ${now.toISOString()}::timestamptz)
    `,
  );
  return Number(rows[0]!.c);
}

export async function loadStandPrices(
  tx: Db,
  raceDayId: number,
  standIds: readonly number[],
): Promise<Map<number, { priceMinor: number; currency: Currency; kind: 'reserved' | 'general' }>> {
  const uniqueStandIds = [...new Set(standIds)];
  const rows = await tx
    .select({
      standId: raceDayStands.standId,
      priceMinor: raceDayStands.priceMinor,
      currency: raceDayStands.currency,
      kind: stands.kind,
    })
    .from(raceDayStands)
    .innerJoin(stands, eq(raceDayStands.standId, stands.id))
    .where(and(eq(raceDayStands.raceDayId, raceDayId), inArray(raceDayStands.standId, uniqueStandIds)));
  return new Map(rows.map((r) => [r.standId, r]));
}
