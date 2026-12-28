import type { Db } from '@/db/client';
import {
  assertRaceDayOpen,
  checkOrderRateLimit,
  checkRaceDayOpen,
  countUserDayTickets,
  isPositiveInt4,
  loadStandPrices,
  lockPendingOrder,
  lockSeatsInOrder,
  lockUserForHold,
  persistHoldOrder,
  readClockTimestamp,
  releaseLockedPendingOrder,
  RollbackError,
} from './hold-tx';
import { getLimits } from './limits';
import type { HeldOrder, HoldError, Locale, Result } from './types';

export { holdGeneral, type HoldGeneralInput } from './hold-general';

export interface HoldSeatsInput {
  userId: string;
  raceDayId: number;
  seatIds: readonly number[];
  locale: Locale;
}

function validateBasicSeatIds(input: HoldSeatsInput): boolean {
  if (!isPositiveInt4(input.raceDayId) || input.seatIds.length === 0) return false;
  const seen = new Set<number>();
  for (const id of input.seatIds) {
    if (!isPositiveInt4(id) || seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}

async function runHoldSeatsTx(tdb: Db, input: HoldSeatsInput): Promise<HeldOrder> {
  if (!(await lockUserForHold(tdb, input.userId))) {
    throw new RollbackError<HoldError>({ code: 'EMAIL_NOT_VERIFIED' });
  }
  const pending = await lockPendingOrder(tdb, input.userId);
  const lockedSeats = await lockSeatsInOrder(tdb, [...(pending?.seatIds ?? []), ...input.seatIds]);
  const now = await readClockTimestamp(tdb);
  const limits = await getLimits(tdb);
  if (input.seatIds.length > limits.ticketsPerDay) {
    throw new RollbackError<HoldError>({ code: 'INVALID_SELECTION' });
  }
  assertRaceDayOpen(await checkRaceDayOpen(tdb, input.raceDayId, now, limits));

  const seatById = new Map(lockedSeats.map((s) => [s.id, s]));
  const requestedSeats = input.seatIds.map((id) => seatById.get(id));
  if (requestedSeats.some((s) => s === undefined)) {
    throw new RollbackError<HoldError>({ code: 'INVALID_SELECTION' });
  }
  const standIds = requestedSeats.map((s) => s!.standId);
  const prices = await loadStandPrices(tdb, input.raceDayId, standIds);
  if (standIds.some((id) => prices.get(id)?.kind !== 'reserved')) {
    throw new RollbackError<HoldError>({ code: 'INVALID_SELECTION' });
  }
  const currencies = new Set(standIds.map((id) => prices.get(id)!.currency));
  if (currencies.size !== 1) {
    throw new RollbackError<HoldError>({ code: 'INVALID_SELECTION' });
  }

  await releaseLockedPendingOrder(tdb, pending, now);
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

  const currency = prices.get(standIds[0]!)!.currency;
  const expiresAt = new Date(now.getTime() + limits.holdMinutes * 60_000);
  const items = requestedSeats
    .map((s) => ({
      seatId: s!.id,
      standId: s!.standId,
      standCode: s!.standCode,
      row: s!.row,
      number: s!.number,
      priceMinor: prices.get(s!.standId)!.priceMinor,
    }))
    .sort((a, b) => a.seatId - b.seatId);

  return persistHoldOrder(tdb, {
    userId: input.userId,
    raceDayId: input.raceDayId,
    locale: input.locale,
    now,
    expiresAt,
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
