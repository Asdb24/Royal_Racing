import { sql } from 'drizzle-orm';
import { isPgId } from '@/db/int4';
import type { Db } from '@/db/client';
import { isBallotBlockingRegularSale, lockLotteryForShare } from './ballot-gate';
import {
  assertRaceDayOpen,
  buildResaleReleaseInstruction,
  checkOrderRateLimit,
  countUserDayTickets,
  evaluateRaceDayOpen,
  loadStandPrices,
  lockOpenPaymentsForOrder,
  lockPendingOrder,
  lockPendingResaleForRelease,
  lockRaceDaysForShare,
  lockSeatsInOrder,
  MAX_PENDING_CONTEXT_RETRIES,
  pendingOrderContextMatches,
  persistHoldOrder,
  preReadPendingOrderContext,
  readClockTimestamp,
  releaseLockedPendingOrder,
  RollbackError,
  type PendingOrderContext,
} from './hold-tx';
import {
  assertNoWaitlistForStands,
  lockRaceDayStandsForShare,
  lockUserForHoldWithMeta,
  preReadStandPairsForSeats,
  type RaceDayStandPair,
} from './waitlist-guard';
import { getLimits } from './limits';
import type { HeldOrder, HoldError, Locale, Result, SeatType } from './types';

export { holdGeneral, type HoldGeneralInput } from './hold-general';

export interface HoldSeatsInput {
  userId: string;
  raceDayId: number;
  seatIds: readonly number[];
  locale: Locale;
}

function validateBasicSeatIds(input: HoldSeatsInput): boolean {
  if (!isPgId(input.raceDayId) || input.seatIds.length === 0) return false;
  const seen = new Set<number>();
  for (const id of input.seatIds) {
    if (!isPgId(id) || seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}

export function hasUnpairedCompanion(
  selected: ReadonlyArray<{ standId: number; row: string; number: number; type: SeatType }>,
): boolean {
  return selected.some(
    (seat) =>
      seat.type === 'companion' &&
      !selected.some(
        (other) =>
          other.type === 'wheelchair' &&
          other.standId === seat.standId &&
          other.row === seat.row &&
          Math.abs(other.number - seat.number) === 1,
      ),
  );
}

type LockedSeat = Awaited<ReturnType<typeof lockSeatsInOrder>>[number];

export async function resolveReservedSeatPrices(
  tdb: Db,
  raceDayId: number,
  seatIds: readonly number[],
  lockedSeats: readonly LockedSeat[],
) {
  const seatById = new Map(lockedSeats.map((s) => [s.id, s]));
  const requestedSeats = seatIds.map((id) => seatById.get(id));
  if (requestedSeats.some((s) => s === undefined)) {
    throw new RollbackError<HoldError>({ code: 'INVALID_SELECTION' });
  }
  const standIds = requestedSeats.map((s) => s!.standId);
  const prices = await loadStandPrices(tdb, raceDayId, standIds);
  if (standIds.some((id) => prices.get(id)?.kind !== 'reserved')) {
    throw new RollbackError<HoldError>({ code: 'INVALID_SELECTION' });
  }
  const currencies = new Set(standIds.map((id) => prices.get(id)!.currency));
  if (currencies.size !== 1) {
    throw new RollbackError<HoldError>({ code: 'INVALID_SELECTION' });
  }
  if (hasUnpairedCompanion(requestedSeats.map((s) => s!))) {
    throw new RollbackError<HoldError>({ code: 'COMPANION_NEEDS_WHEELCHAIR' });
  }
  return {
    currency: prices.get(standIds[0]!)!.currency,
    items: requestedSeats
      .map((s) => ({
        seatId: s!.id,
        standId: s!.standId,
        standCode: s!.standCode,
        row: s!.row,
        number: s!.number,
        priceMinor: prices.get(s!.standId)!.priceMinor,
      }))
      .sort((a, b) => a.seatId - b.seatId),
  };
}

async function lockAndCheckHoldSeats(
  tdb: Db,
  input: HoldSeatsInput,
  preRead: PendingOrderContext | null,
  standPairs: ReadonlyArray<RaceDayStandPair>,
) {
  const lockedDays = await lockRaceDaysForShare(tdb, [
    input.raceDayId,
    ...(preRead?.raceDayIds ?? []),
  ]);
  const lockedDay = lockedDays.get(input.raceDayId) ?? null;
  const lottery = await lockLotteryForShare(tdb, input.raceDayId);
  await lockRaceDayStandsForShare(tdb, standPairs);
  const user = await lockUserForHoldWithMeta(tdb, input.userId);
  if (!user?.emailVerified) {
    throw new RollbackError<HoldError>({ code: 'EMAIL_NOT_VERIFIED' });
  }
  await assertNoWaitlistForStands(tdb, standPairs, { actorIsDemo: user.isDemo });
  const pending = await lockPendingOrder(tdb, input.userId);
  if (!pendingOrderContextMatches(preRead, pending?.context ?? null)) {
    throw new RollbackError<'PENDING_CONTEXT_CHANGED'>('PENDING_CONTEXT_CHANGED');
  }
  // Canonical lock order: 1 race_days -> 3 lotteries -> 4 race_day_stands -> 5 users -> 6 orders -> 7 payments -> 9 seats -> 10 seat_claims -> 11 tickets -> 13 resale_listings
  const openPayments = pending ? await lockOpenPaymentsForOrder(tdb, pending.id) : [];
  const lockedSeats = await lockSeatsInOrder(tdb, [...(pending?.seatIds ?? []), ...input.seatIds]);
  if (pending?.context.resaleListingId !== null && pending) {
    await tdb.execute(sql`SELECT race_day_id, seat_id FROM seat_claims WHERE order_id = ${pending.id} AND state = 'held' ORDER BY race_day_id, seat_id FOR UPDATE`);
  }
  const lockedResale = await lockPendingResaleForRelease(tdb, pending);
  const now = await readClockTimestamp(tdb);
  if (isBallotBlockingRegularSale(lottery, now)) {
    throw new RollbackError<HoldError>({
      code: 'BALLOT_ONLY',
      lotteryId: lottery!.id,
      status: lottery!.status as 'scheduled' | 'open' | 'claim_window',
    });
  }
  return { lockedDays, lockedDay, pending, openPayments, lockedSeats, lockedResale, now };
}

async function runHoldSeatsTx(
  tdb: Db,
  input: HoldSeatsInput,
  preRead: PendingOrderContext | null,
  standPairs: ReadonlyArray<RaceDayStandPair>,
): Promise<HeldOrder> {
  const { lockedDays, lockedDay, pending, openPayments, lockedSeats, lockedResale, now } = await lockAndCheckHoldSeats(
    tdb,
    input,
    preRead,
    standPairs,
  );
  const lockedStandIds = new Set(standPairs.map((p) => p.standId));
  if (lockedSeats.some((s) => input.seatIds.includes(s.id) && !lockedStandIds.has(s.standId))) {
    throw new RollbackError<'PENDING_CONTEXT_CHANGED'>('PENDING_CONTEXT_CHANGED');
  }
  const limits = await getLimits(tdb);
  if (input.seatIds.length > limits.ticketsPerDay) {
    throw new RollbackError<HoldError>({ code: 'INVALID_SELECTION' });
  }
  assertRaceDayOpen(evaluateRaceDayOpen(lockedDay, now, limits));

  const { currency, items } = await resolveReservedSeatPrices(
    tdb,
    input.raceDayId,
    input.seatIds,
    lockedSeats,
  );
  const resaleRelease = buildResaleReleaseInstruction(lockedResale, lockedDays, now, limits);
  await releaseLockedPendingOrder(tdb, pending, now, openPayments, { resaleRelease });
  if (!(await checkOrderRateLimit(tdb, input.userId, now))) {
    throw new RollbackError<HoldError>({ code: 'TOO_MANY_REQUESTS' });
  }
  const have = await countUserDayTickets(tdb, input.userId, input.raceDayId, now);
  if (have + input.seatIds.length > limits.ticketsPerDay) {
    throw new RollbackError<HoldError>({
      code: 'LIMIT_EXCEEDED',
      limit: limits.ticketsPerDay,
      have,
    });
  }

  return persistHoldOrder(tdb, {
    userId: input.userId,
    raceDayId: input.raceDayId,
    locale: input.locale,
    now,
    expiresAt: new Date(Math.min(now.getTime() + limits.holdMinutes * 60_000, lockedDay!.firstRaceAt.getTime())),
    currency,
    items,
  });
}

export async function holdSeats(
  db: Db,
  input: HoldSeatsInput,
): Promise<Result<HeldOrder, HoldError>> {
  if (!validateBasicSeatIds(input)) {
    return { ok: false, error: { code: 'INVALID_SELECTION' } };
  }
  for (let attempt = 1; attempt <= MAX_PENDING_CONTEXT_RETRIES; attempt++) {
    const preRead = await preReadPendingOrderContext(db, input.userId);
    const standPairs = await preReadStandPairsForSeats(db, input.raceDayId, input.seatIds);
    try {
      const order = await db.transaction((tx) =>
        runHoldSeatsTx(tx as unknown as Db, input, preRead, standPairs),
      );
      return { ok: true, value: order };
    } catch (err) {
      if (err instanceof RollbackError) {
        if (err.payload === 'PENDING_CONTEXT_CHANGED') {
          if (attempt < MAX_PENDING_CONTEXT_RETRIES) continue;
          return { ok: false, error: { code: 'TOO_MANY_REQUESTS' } };
        }
        return { ok: false, error: err.payload as HoldError };
      }
      throw err;
    }
  }
  return { ok: false, error: { code: 'TOO_MANY_REQUESTS' } };
}
