import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import {
  lockLotteriesForShare,
  lockRaceDaysForShare,
  lockRaceDayStandsForShare,
  type LockedLotteryRow,
  type LockedRaceDay,
  type RaceDayStandPair,
} from '@/modules/booking';
import type { Currency } from './events';

export interface LockedOrderRow {
  id: number;
  code: string;
  userId: string | null;
  raceDayId: number;
  packageId: number | null;
  lotteryEntryId: number | null;
  status: 'pending' | 'paid' | 'expired' | 'cancelled' | 'partially_refunded' | 'refunded';
  currency: Currency;
  totalMinor: number;
  expiresAt: Date;
  isDemo: boolean;
}

export interface LockedLotteryEntryRow {
  id: number;
  userId: string | null;
  status: 'submitted' | 'withdrawn' | 'won' | 'lost' | 'claimed' | 'expired' | 'cancelled';
  claimExpiresAt: Date | null;
}

export interface SettleLockContext {
  day: LockedRaceDay | null;
  days: Array<LockedRaceDay & { id: number }>;
  dayIds: number[];
  pkgStatus: string | null;
  lottery: LockedLotteryRow | null;
  lotteries: LockedLotteryRow[];
  lotteryEntry: LockedLotteryEntryRow | null;
  standPairs: RaceDayStandPair[];
  userExists: boolean;
  order: LockedOrderRow;
  targetPayment: { id: number; status: 'open' | 'succeeded' | 'declined' | 'expired' };
  hasOtherOpenPayment: boolean;
  items: Array<{ orderItemId: number; raceDayId: number; seatId: number }>;
  now: Date;
}

async function lockOrderDependencies(tdb: Db, orderId: number) {
  const addOnIds = await queryRows<{ race_day_add_on_id: number }>(
    tdb,
    sql`SELECT race_day_add_on_id FROM order_add_ons WHERE order_id = ${orderId} ORDER BY race_day_add_on_id`,
  );
  if (addOnIds.length > 0) {
    const aoList = sql.join(addOnIds.map((a) => sql`${Number(a.race_day_add_on_id)}::int`), sql`, `);
    await tdb.execute(sql`SELECT id FROM race_day_add_ons WHERE id IN (${aoList}) ORDER BY id FOR UPDATE`);
  }
  const itemRows = await queryRows<{ id: number; race_day_id: number; seat_id: number }>(
    tdb,
    sql`SELECT id, race_day_id, seat_id FROM order_items WHERE order_id = ${orderId} ORDER BY race_day_id ASC, seat_id ASC`,
  );
  const items = itemRows.map((r) => ({
    orderItemId: Number(r.id),
    raceDayId: Number(r.race_day_id),
    seatId: Number(r.seat_id),
  }));
  const uniqueSeats = [...new Set(items.map((i) => i.seatId))].sort((a, b) => a - b);
  if (uniqueSeats.length > 0) {
    const seatList = sql.join(uniqueSeats.map((id) => sql`${id}::int`), sql`, `);
    await tdb.execute(sql`SELECT id FROM seats WHERE id IN (${seatList}) ORDER BY id FOR NO KEY UPDATE`);
  }
  await tdb.execute(
    sql`SELECT race_day_id, seat_id FROM seat_claims WHERE order_id = ${orderId} AND state = 'held' ORDER BY race_day_id ASC, seat_id ASC FOR UPDATE`,
  );
  return items;
}

async function lockLotteryEntryIfPresent(
  tdb: Db,
  lotteryEntryId: number | null,
): Promise<LockedLotteryEntryRow | null> {
  if (lotteryEntryId === null) return null;
  const entryRow = (
    await queryRows<{
      id: number; user_id: string | null;
      status: LockedLotteryEntryRow['status']; claim_expires_at: Date | string | null;
    }>(
      tdb,
      sql`SELECT id, user_id, status, claim_expires_at FROM lottery_entries WHERE id = ${lotteryEntryId} FOR UPDATE`,
    )
  )[0];
  if (!entryRow) return null;
  return {
    id: Number(entryRow.id), userId: entryRow.user_id, status: entryRow.status,
    claimExpiresAt: entryRow.claim_expires_at ? new Date(entryRow.claim_expires_at) : null,
  };
}

async function preReadSettleTargets(tdb: Db, orderId: number, fallbackRaceDayId: number) {
  const preOrder = (await queryRows<{ package_id: number | null }>(tdb, sql`SELECT package_id FROM orders WHERE id = ${orderId}`))[0];
  if (!preOrder) return null;
  const preItems = await queryRows<{ race_day_id: number; stand_id: number }>(
    tdb,
    sql`SELECT DISTINCT oi.race_day_id, s.stand_id FROM order_items oi JOIN seats s ON s.id = oi.seat_id WHERE oi.order_id = ${orderId} ORDER BY oi.race_day_id ASC, s.stand_id ASC`,
  );
  return {
    dayIds: [...new Set([fallbackRaceDayId, ...preItems.map((r) => Number(r.race_day_id))])].sort((a, b) => a - b),
    standPairs: preItems.map((r) => ({ raceDayId: Number(r.race_day_id), standId: Number(r.stand_id) })),
    prePkgId: preOrder.package_id === null ? null : Number(preOrder.package_id),
  };
}

export async function acquireSettleLocks(
  tdb: Db,
  targetPaymentId: number,
  orderId: number,
  fallbackRaceDayId: number,
  userId: string | null,
): Promise<SettleLockContext | null> {
  const pre = await preReadSettleTargets(tdb, orderId, fallbackRaceDayId);
  if (!pre) return null;
  // Canonical lock order: 1. race_days -> 2. packages -> 3. lotteries -> 4. race_day_stands -> 5. users -> 6. orders -> 7. payments -> 8..15
  const daysMap = await lockRaceDaysForShare(tdb, pre.dayIds);
  const pkgStatus = pre.prePkgId !== null
    ? (await queryRows<{ status: string }>(tdb, sql`SELECT status FROM packages WHERE id = ${pre.prePkgId} FOR SHARE`))[0]?.status ?? 'cancelled'
    : null;
  const lotteries = await lockLotteriesForShare(tdb, pre.dayIds);
  await lockRaceDayStandsForShare(tdb, pre.standPairs);
  const userExists = userId ? (await queryRows<{ id: string }>(tdb, sql`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`)).length > 0 : false;
  const ordRow = (await queryRows<{
    id: number; code: string; user_id: string | null; race_day_id: number; package_id: number | null;
    lottery_entry_id: number | null; status: LockedOrderRow['status']; currency: Currency; total_minor: number; expires_at: Date | string; is_demo: boolean;
  }>(tdb, sql`SELECT id, code, user_id, race_day_id, package_id, lottery_entry_id, status, currency, total_minor, expires_at, is_demo FROM orders WHERE id = ${orderId} FOR UPDATE`))[0];
  if (!ordRow) return null;
  const payRows = await queryRows<{ id: number; status: SettleLockContext['targetPayment']['status'] }>(
    tdb, sql`SELECT id, status FROM payments WHERE order_id = ${orderId} ORDER BY id FOR UPDATE`,
  );
  const targetPayment = payRows.find((p) => Number(p.id) === targetPaymentId);
  if (!targetPayment) return null;
  const items = await lockOrderDependencies(tdb, orderId);
  const lockedDaySet = new Set(pre.dayIds);
  if (items.some((i) => !lockedDaySet.has(i.raceDayId))) throw new Error(`Settle lock mismatch for order ${orderId}`);
  const lotteryEntryId = ordRow.lottery_entry_id === null ? null : Number(ordRow.lottery_entry_id);
  const lotteryEntry = await lockLotteryEntryIfPresent(tdb, lotteryEntryId);
  const now = new Date((await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  return {
    day: daysMap.get(Number(ordRow.race_day_id)) ?? null,
    days: pre.dayIds.flatMap((id) => {
      const day = daysMap.get(id);
      return day ? [{ ...day, id }] : [];
    }),
    dayIds: pre.dayIds, pkgStatus,
    lottery: lotteries.find((l) => l.raceDayId === Number(ordRow.race_day_id)) ?? null,
    lotteries, lotteryEntry, standPairs: pre.standPairs, userExists: userExists && ordRow.user_id !== null,
    order: {
      id: Number(ordRow.id), code: ordRow.code, userId: ordRow.user_id, raceDayId: Number(ordRow.race_day_id),
      packageId: ordRow.package_id === null ? null : Number(ordRow.package_id), lotteryEntryId,
      status: ordRow.status, currency: ordRow.currency, totalMinor: Number(ordRow.total_minor), expiresAt: new Date(ordRow.expires_at),
      isDemo: ordRow.is_demo === true,
    },
    targetPayment: { id: Number(targetPayment.id), status: targetPayment.status },
    hasOtherOpenPayment: payRows.some((p) => Number(p.id) !== targetPaymentId && p.status === 'open'),
    items, now,
  };
}
