import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import {
  getLimits,
  preReadPendingOrderContext,
  resolveReservedSeatPrices,
  type HeldOrder,
  type PendingOrderContext,
} from '@/modules/booking';
import {
  buildResaleReleaseInstruction,
  checkOrderRateLimit,
  countUserDayTickets,
  evaluateRaceDayOpen,
  MAX_PENDING_CONTEXT_RETRIES,
  persistHoldOrder,
  releaseLockedPendingOrder,
  RollbackError,
} from '@/modules/booking/hold-tx';
import { lockAndValidateBallotEntry, lockBallotHoldContext } from './hold-shared';
import type { BallotHoldError, BallotHoldResult, HoldBallotSeatsInput } from './types';

async function runHoldBallotSeatsTx(
  tdb: Db,
  refRaceDayId: number,
  input: HoldBallotSeatsInput,
  preRead: PendingOrderContext | null,
): Promise<HeldOrder> {
  const ctx = await lockBallotHoldContext(tdb, input.userId, refRaceDayId, input.seatIds, preRead);
  const entry = await lockAndValidateBallotEntry(tdb, {
    userId: input.userId, entryId: input.entryId, refRaceDayId,
    userIsDemo: Boolean(ctx.user.is_demo), lottery: ctx.lottery, requestedCount: input.seatIds.length,
  });
  const now = entry.now;
  const limits = await getLimits(tdb);
  if (evaluateRaceDayOpen(ctx.lockedDay, now, limits) !== 'OPEN') {
    throw new RollbackError<BallotHoldError>({ code: 'SALES_CLOSED' });
  }
  if (input.seatIds.length > limits.ticketsPerDay) {
    throw new RollbackError<BallotHoldError>({ code: 'INVALID_SELECTION' });
  }
  const requested = input.seatIds.map((id) => ctx.lockedSeats.find((s) => s.id === id));
  if (requested.some((s) => s === undefined)) {
    throw new RollbackError<BallotHoldError>({ code: 'INVALID_SELECTION' });
  }
  if (requested.some((s) => s!.standId !== entry.standId)) {
    throw new RollbackError<BallotHoldError>({ code: 'BALLOT_WRONG_STAND' });
  }
  const { currency, items } = await resolveReservedSeatPrices(tdb, refRaceDayId, input.seatIds, ctx.lockedSeats);
  const resaleRelease = buildResaleReleaseInstruction(ctx.lockedResale, ctx.lockedDays, now, limits);
  await releaseLockedPendingOrder(tdb, ctx.pending, now, ctx.openPayments, { resaleRelease });
  if (!(await checkOrderRateLimit(tdb, input.userId, now))) {
    throw new RollbackError<BallotHoldError>({ code: 'TOO_MANY_REQUESTS' });
  }
  const have = await countUserDayTickets(tdb, input.userId, refRaceDayId, now);
  if (have + input.seatIds.length > limits.ticketsPerDay) {
    throw new RollbackError<BallotHoldError>({ code: 'LIMIT_EXCEEDED', limit: limits.ticketsPerDay, have });
  }
  const expiresAt = new Date(
    Math.min(now.getTime() + limits.holdMinutes * 60_000, entry.claimEndsMs, ctx.lockedDay!.firstRaceAt.getTime()),
  );
  return persistHoldOrder(tdb, {
    userId: input.userId, raceDayId: refRaceDayId, locale: input.locale,
    now, expiresAt, currency, lotteryEntryId: entry.id, items,
  });
}

export async function holdBallotSeats(db: Db, input: HoldBallotSeatsInput): Promise<BallotHoldResult> {
  const uniqueIds = new Set(input.seatIds);
  if (!input.userId || !isPgId(input.entryId) || input.seatIds.length === 0 || uniqueIds.size !== input.seatIds.length || input.seatIds.some((id) => !isPgId(id))) {
    return { ok: false, error: { code: 'INVALID_SELECTION' } };
  }
  const ref = (await queryRows<{ race_day_id: number; user_id: string | null }>(
    db, sql`SELECT race_day_id, user_id FROM lottery_entries WHERE id = ${input.entryId}`,
  ))[0];
  if (!ref || ref.user_id !== input.userId) return { ok: false, error: { code: 'BALLOT_ENTRY_INVALID' } };
  for (let attempt = 1; attempt <= MAX_PENDING_CONTEXT_RETRIES; attempt++) {
    const preRead = await preReadPendingOrderContext(db, input.userId);
    try {
      const order = await db.transaction((tx) => runHoldBallotSeatsTx(tx as unknown as Db, Number(ref.race_day_id), input, preRead));
      return { ok: true, value: order };
    } catch (err) {
      if (err instanceof RollbackError) {
        if (err.payload === 'PENDING_CONTEXT_CHANGED') {
          if (attempt < MAX_PENDING_CONTEXT_RETRIES) continue;
          return { ok: false, error: { code: 'TOO_MANY_REQUESTS' } };
        }
        return { ok: false, error: err.payload as BallotHoldError };
      }
      throw err;
    }
  }
  return { ok: false, error: { code: 'TOO_MANY_REQUESTS' } };
}
