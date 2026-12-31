import { and, asc, eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { orderItems, orders, seatClaims, seats, stands } from '@/db/schema';
import { isBallotBlockingRegularSale, lockLotteriesForShare } from './ballot-gate';
import {
  evaluateHeldOrderRaceDay,
  lockRaceDaysForShare,
  lockHeldClaimsInOrder,
  lockSeatsInOrder,
  lockUserForHold,
  readClockTimestamp,
  RollbackError,
} from './hold-tx';
import { getLimits } from './limits';
import type { Currency, ExtendHoldError, HeldOrder, HeldOrderItem, Result } from './types';
import { isWaitlistOrder } from './waitlist-guard';

export async function loadOrderItems(db: Db, orderId: number): Promise<HeldOrderItem[]> {
  return db
    .select({
      raceDayId: orderItems.raceDayId,
      seatId: orderItems.seatId,
      standCode: stands.code,
      row: seats.row,
      number: seats.number,
      priceMinor: orderItems.priceMinor,
    })
    .from(orderItems)
    .innerJoin(seats, eq(orderItems.seatId, seats.id))
    .innerJoin(stands, eq(orderItems.standId, stands.id))
    .where(eq(orderItems.orderId, orderId))
    .orderBy(asc(orderItems.raceDayId), asc(orderItems.seatId));
}

export async function preReadOrderDayIds(
  tdb: Db,
  orderId: number,
  fallbackDayId: number,
): Promise<number[]> {
  const rows = await queryRows<{ race_day_id: number }>(
    tdb,
    sql`SELECT DISTINCT race_day_id FROM order_items WHERE order_id = ${orderId} ORDER BY race_day_id ASC`,
  );
  return [...new Set([fallbackDayId, ...rows.map((r) => Number(r.race_day_id))])].sort((a, b) => a - b);
}

interface LockedLotteryEntryRow {
  id: number;
  user_id: string | null;
  status: string;
  claim_expires_at: Date | string | null;
}

async function lockLotteryEntryForUpdate(
  tdb: Db,
  lotteryEntryId: number | null,
): Promise<LockedLotteryEntryRow | null> {
  if (lotteryEntryId === null) return null;
  const rows = await queryRows<LockedLotteryEntryRow>(
    tdb,
    sql`SELECT id, user_id, status, claim_expires_at FROM lottery_entries WHERE id = ${lotteryEntryId} FOR UPDATE`,
  );
  return rows[0] ?? null;
}

async function lockExtendHoldContext(tdb: Db, input: { userId: string; orderId: number }) {
  const ref = (
    await queryRows<{ race_day_id: number; lottery_entry_id: number | null; package_id: number | null }>(
      tdb,
      sql`SELECT race_day_id, lottery_entry_id, package_id FROM orders WHERE id = ${input.orderId} AND user_id = ${input.userId}`,
    )
  )[0];
  if (!ref) throw new RollbackError<ExtendHoldError>('NOT_FOUND');

  // Canonical lock order: race_days (1) -> packages (2) -> lotteries (3) -> users (5) -> orders (6) -> seats (9) -> seat_claims (10) -> lottery_entries (15)
  const dayIds = await preReadOrderDayIds(tdb, input.orderId, Number(ref.race_day_id));
  const lockedDays = await lockRaceDaysForShare(tdb, dayIds);
  const pkgStatus =
    ref.package_id !== null
      ? (await queryRows<{ status: string }>(tdb, sql`SELECT status FROM packages WHERE id = ${Number(ref.package_id)} FOR SHARE`))[0]?.status ?? 'cancelled'
      : null;
  const lotteries = await lockLotteriesForShare(tdb, dayIds);
  const lottery = lotteries.find((l) => l.raceDayId === Number(ref.race_day_id)) ?? null;
  await lockUserForHold(tdb, input.userId);
  const row = (
    await queryRows<{
      id: number; code: string; expires_at: Date | string;
      total_minor: number; currency: Currency; extensions: number;
      lottery_entry_id: number | null; package_id: number | null; resale_listing_id: number | null;
    }>(
      tdb,
      sql`
        SELECT id, code, expires_at, total_minor, currency, extensions, lottery_entry_id, package_id, resale_listing_id
        FROM orders WHERE id = ${input.orderId} AND user_id = ${input.userId} AND status = 'pending' FOR UPDATE
      `,
    )
  )[0];
  if (!row || row.resale_listing_id !== null) throw new RollbackError<ExtendHoldError>('NOT_FOUND');
  const lockedEntryId = row.lottery_entry_id === null ? null : Number(row.lottery_entry_id);
  const refEntryId = ref.lottery_entry_id === null ? null : Number(ref.lottery_entry_id);
  const lockedPkgId = row.package_id === null ? null : Number(row.package_id);
  const refPkgId = ref.package_id === null ? null : Number(ref.package_id);
  if (lockedEntryId !== refEntryId || lockedPkgId !== refPkgId) throw new RollbackError<ExtendHoldError>('EXPIRED');

  const itemRows = await queryRows<{ seat_id: number }>(
    tdb,
    sql`SELECT DISTINCT seat_id FROM order_items WHERE order_id = ${input.orderId} ORDER BY seat_id`,
  );
  await lockSeatsInOrder(tdb, itemRows.map((r) => Number(r.seat_id)));
  await lockHeldClaimsInOrder(tdb, input.orderId);
  const lotteryEntry = await lockLotteryEntryForUpdate(tdb, lockedEntryId);
  return {
    lockedDays: dayIds.map((id) => lockedDays.get(id) ?? null),
    pkgStatus,
    lotteries,
    lottery,
    lotteryEntry,
    row,
    lockedEntryId,
    lockedPkgId,
  };
}

function isLotteryEntryClaimable(
  entry: LockedLotteryEntryRow | null,
  userId: string,
  now: Date,
): entry is LockedLotteryEntryRow & { claim_expires_at: Date | string } {
  return (
    entry !== null &&
    entry.user_id === userId &&
    entry.status === 'won' &&
    entry.claim_expires_at !== null &&
    new Date(entry.claim_expires_at).getTime() > now.getTime()
  );
}

function assertExtendEligible(
  ctx: Awaited<ReturnType<typeof lockExtendHoldContext>>,
  userId: string,
  now: Date,
  limits: Awaited<ReturnType<typeof getLimits>>,
): { oldExpiresAt: Date; claimCapMs: number } {
  const oldExpiresAt = new Date(ctx.row.expires_at);
  if (oldExpiresAt.getTime() <= now.getTime()) throw new RollbackError<ExtendHoldError>('EXPIRED');
  if (ctx.pkgStatus === 'cancelled') throw new RollbackError<ExtendHoldError>('EXPIRED');
  if (ctx.lockedDays.some((d) => evaluateHeldOrderRaceDay(d, now) !== 'OPEN')) {
    throw new RollbackError<ExtendHoldError>('EXPIRED');
  }
  if (ctx.lockedEntryId !== null) {
    if (
      !ctx.lottery ||
      ctx.lottery.status !== 'claim_window' ||
      !isBallotBlockingRegularSale(ctx.lottery, now) ||
      !isLotteryEntryClaimable(ctx.lotteryEntry, userId, now)
    ) {
      throw new RollbackError<ExtendHoldError>('EXPIRED');
    }
  } else if (ctx.lotteries.some((l) => isBallotBlockingRegularSale(l, now))) {
    throw new RollbackError<ExtendHoldError>('BALLOT_ACTIVE');
  }
  if (Number(ctx.row.extensions) >= limits.holdExtensions) {
    throw new RollbackError<ExtendHoldError>('NO_EXTENSIONS_LEFT');
  }
  const claimCapMs =
    ctx.lockedEntryId !== null && ctx.lottery?.claimEndsAt && ctx.lotteryEntry?.claim_expires_at
      ? Math.min(ctx.lottery.claimEndsAt.getTime(), new Date(ctx.lotteryEntry.claim_expires_at).getTime())
      : Infinity;
  return { oldExpiresAt, claimCapMs };
}

async function runExtendHoldTx(
  tdb: Db,
  input: { userId: string; orderId: number },
): Promise<HeldOrder> {
  const ctx = await lockExtendHoldContext(tdb, input);
  const now = await readClockTimestamp(tdb);
  const limits = await getLimits(tdb);
  const { oldExpiresAt, claimCapMs } = assertExtendEligible(ctx, input.userId, now, limits);
  const minFirstRaceMs = Math.min(...ctx.lockedDays.map((d) => d!.firstRaceAt.getTime()));
  if (await isWaitlistOrder(tdb, input.orderId)) {
    throw new RollbackError<ExtendHoldError>('NO_EXTENSIONS_LEFT');
  }
  const newExpiresAt = new Date(
    Math.min(oldExpiresAt.getTime() + limits.holdMinutes * 60_000, claimCapMs, minFirstRaceMs),
  );
  if (newExpiresAt.getTime() <= oldExpiresAt.getTime()) {
    throw new RollbackError<ExtendHoldError>('NO_EXTENSIONS_LEFT');
  }
  await tdb
    .update(orders)
    .set({ expiresAt: newExpiresAt, extensions: Number(ctx.row.extensions) + 1 })
    .where(eq(orders.id, input.orderId));
  await tdb
    .update(seatClaims)
    .set({ expiresAt: newExpiresAt })
    .where(and(eq(seatClaims.orderId, input.orderId), eq(seatClaims.state, 'held')));
  const items = await loadOrderItems(tdb, input.orderId);
  return {
    orderId: Number(ctx.row.id),
    code: ctx.row.code,
    expiresAt: newExpiresAt,
    totalMinor: Number(ctx.row.total_minor),
    currency: ctx.row.currency,
    packageId: ctx.lockedPkgId,
    items,
  };
}

export async function extendHold(
  db: Db,
  input: { userId: string; orderId: number },
): Promise<Result<HeldOrder, ExtendHoldError>> {
  if (!isPgId(input.orderId)) {
    return { ok: false, error: 'NOT_FOUND' };
  }
  try {
    const order = await db.transaction((tx) => runExtendHoldTx(tx as unknown as Db, input));
    return { ok: true, value: order };
  } catch (err) {
    if (err instanceof RollbackError) {
      return { ok: false, error: err.payload as ExtendHoldError };
    }
    throw err;
  }
}
