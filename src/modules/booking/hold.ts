import { isPgId } from '@/db/int4';
import type { Db } from '@/db/client';
import {
  assertRaceDayOpen,
  checkOrderRateLimit,
  countUserDayTickets,
  evaluateRaceDayOpen,
  loadStandPrices,
  lockOpenPaymentsForOrder,
  lockPendingOrder,
  lockRaceDayForShare,
  lockSeatsInOrder,
  lockUserForHold,
  persistHoldOrder,
  readClockTimestamp,
  releaseLockedPendingOrder,
  RollbackError,
} from './hold-tx';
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

function hasUnpairedCompanion(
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

async function resolveReservedSeatPrices(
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

async function runHoldSeatsTx(tdb: Db, input: HoldSeatsInput): Promise<HeldOrder> {
  const lockedDay = await lockRaceDayForShare(tdb, input.raceDayId);
  if (!(await lockUserForHold(tdb, input.userId))) {
    throw new RollbackError<HoldError>({ code: 'EMAIL_NOT_VERIFIED' });
  }
  const pending = await lockPendingOrder(tdb, input.userId);
  // Canonical lock order: race_days -> users -> orders -> payments -> seats
  const openPayments = pending ? await lockOpenPaymentsForOrder(tdb, pending.id) : [];
  const lockedSeats = await lockSeatsInOrder(tdb, [...(pending?.seatIds ?? []), ...input.seatIds]);
  const now = await readClockTimestamp(tdb);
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
  await releaseLockedPendingOrder(tdb, pending, now, openPayments);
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
  try {
    const order = await db.transaction((tx) => runHoldSeatsTx(tx as unknown as Db, input));
    return { ok: true, value: order };
  } catch (err) {
    if (err instanceof RollbackError) {
      return { ok: false, error: err.payload as HoldError };
    }
    throw err;
  }
}
