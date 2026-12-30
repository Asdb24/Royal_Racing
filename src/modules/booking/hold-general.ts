import { isPgId } from '@/db/int4';
import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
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
} from './waitlist-guard';
import { getLimits } from './limits';
import type { HeldOrder, HoldError, Locale, Result, StandCode } from './types';

export interface HoldGeneralInput {
  userId: string;
  raceDayId: number;
  standId: number;
  count: number;
  locale: Locale;
}

const GENERAL_RETRY_LIMIT = 5;

function sleepRandomBackoff(): Promise<void> {
  const ms = 10 + crypto.randomInt(41);
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function selectGeneralSeats(
  tx: Db,
  raceDayId: number,
  standId: number,
  count: number,
  now: Date,
): Promise<Array<{ id: number; standCode: StandCode; row: string; number: number }>> {
  const rows = await queryRows<{
    id: number;
    stand_code: StandCode;
    row: string;
    number: number;
  }>(
    tx,
    sql`
      SELECT s.id, st.code AS stand_code, s.row, s.number
      FROM seats s
      JOIN stands st ON st.id = s.stand_id
      WHERE s.stand_id = ${standId}
        AND NOT EXISTS (
          SELECT 1 FROM seat_claims sc
          WHERE sc.race_day_id = ${raceDayId}
            AND sc.seat_id = s.id
            AND (sc.state IN ('sold', 'waitlist_held') OR sc.expires_at > ${now.toISOString()}::timestamptz)
        )
      ORDER BY s.id
      LIMIT ${count}
      FOR NO KEY UPDATE OF s SKIP LOCKED
    `,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    standCode: r.stand_code,
    row: r.row,
    number: Number(r.number),
  }));
}

async function countFreeGeneralSeats(
  tx: Db,
  raceDayId: number,
  standId: number,
  now: Date,
): Promise<number> {
  const rows = await queryRows<{ c: number }>(
    tx,
    sql`
      SELECT count(*)::int AS c
      FROM seats s
      WHERE s.stand_id = ${standId}
        AND NOT EXISTS (
          SELECT 1 FROM seat_claims sc
          WHERE sc.race_day_id = ${raceDayId}
            AND sc.seat_id = s.id
            AND (sc.state IN ('sold', 'waitlist_held') OR sc.expires_at > ${now.toISOString()}::timestamptz)
        )
    `,
  );
  return Number(rows[0]!.c);
}

async function lockAndVerifyGeneralContext(
  tdb: Db,
  input: HoldGeneralInput,
  preRead: PendingOrderContext | null,
) {
  const standPairs = [{ raceDayId: input.raceDayId, standId: input.standId }];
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
  await lockSeatsInOrder(tdb, pending?.seatIds ?? []);
  if (pending && pending.context.resaleListingId !== null) {
    await tdb.execute(sql`SELECT race_day_id, seat_id FROM seat_claims WHERE order_id = ${pending.id} AND state = 'held' ORDER BY race_day_id, seat_id FOR UPDATE`);
  }
  const lockedResale = await lockPendingResaleForRelease(tdb, pending);
  return { lockedDays, lockedDay, lottery, pending, openPayments, lockedResale };
}

async function runHoldGeneralTx(
  tdb: Db,
  input: HoldGeneralInput,
  preRead: PendingOrderContext | null,
): Promise<HeldOrder> {
  const { lockedDays, lockedDay, lottery, pending, openPayments, lockedResale } = await lockAndVerifyGeneralContext(tdb, input, preRead);
  const now = await readClockTimestamp(tdb);
  if (isBallotBlockingRegularSale(lottery, now)) {
    throw new RollbackError<HoldError>({
      code: 'BALLOT_ONLY',
      lotteryId: lottery!.id,
      status: lottery!.status as 'scheduled' | 'open' | 'claim_window',
    });
  }
  const limits = await getLimits(tdb);
  if (input.count > limits.ticketsPerDay) {
    throw new RollbackError<HoldError>({ code: 'INVALID_SELECTION' });
  }
  assertRaceDayOpen(evaluateRaceDayOpen(lockedDay, now, limits));

  const prices = await loadStandPrices(tdb, input.raceDayId, [input.standId]);
  const priceInfo = prices.get(input.standId);
  if (!priceInfo || priceInfo.kind !== 'general') {
    throw new RollbackError<HoldError>({ code: 'INVALID_SELECTION' });
  }

  // Release the user's own pending hold before SKIP LOCKED selection so their released seats are visible to NOT EXISTS.
  const resaleRelease = buildResaleReleaseInstruction(lockedResale, lockedDays, now, limits);
  await releaseLockedPendingOrder(tdb, pending, now, openPayments, { resaleRelease });
  if (!(await checkOrderRateLimit(tdb, input.userId, now))) {
    throw new RollbackError<HoldError>({ code: 'TOO_MANY_REQUESTS' });
  }
  const have = await countUserDayTickets(tdb, input.userId, input.raceDayId, now);
  if (have + input.count > limits.ticketsPerDay) {
    throw new RollbackError<HoldError>({ code: 'LIMIT_EXCEEDED', limit: limits.ticketsPerDay, have });
  }

  const picked = await selectGeneralSeats(tdb, input.raceDayId, input.standId, input.count, now);
  if (picked.length < input.count) {
    const totalFree = await countFreeGeneralSeats(tdb, input.raceDayId, input.standId, now);
    throw new RollbackError<HoldError | 'RETRY'>(totalFree < input.count ? { code: 'SOLD_OUT' } : 'RETRY');
  }
  const expiresAt = new Date(Math.min(now.getTime() + limits.holdMinutes * 60_000, lockedDay!.firstRaceAt.getTime()));
  return persistHoldOrder(tdb, {
    userId: input.userId, raceDayId: input.raceDayId, locale: input.locale, now, expiresAt, currency: priceInfo.currency,
    items: picked.map((s) => ({
      seatId: s.id, standId: input.standId, standCode: s.standCode, row: s.row, number: s.number, priceMinor: priceInfo.priceMinor,
    })),
  });
}

function isRetryableGeneralError(payload: unknown): boolean {
  return (
    payload === 'RETRY' ||
    (typeof payload === 'object' &&
      payload !== null &&
      (payload as HoldError).code === 'SEATS_TAKEN')
  );
}

export async function holdGeneral(
  db: Db,
  input: HoldGeneralInput,
): Promise<Result<HeldOrder, HoldError>> {
  if (
    !isPgId(input.raceDayId) ||
    !isPgId(input.standId) ||
    !Number.isInteger(input.count) ||
    input.count < 1
  ) {
    return { ok: false, error: { code: 'INVALID_SELECTION' } };
  }

  let generalAttempts = 0;
  let pendingContextRetries = 0;
  while (generalAttempts < GENERAL_RETRY_LIMIT) {
    const preRead = await preReadPendingOrderContext(db, input.userId);
    try {
      const order = await db.transaction((tx) =>
        runHoldGeneralTx(tx as unknown as Db, input, preRead),
      );
      return { ok: true, value: order };
    } catch (err) {
      if (err instanceof RollbackError) {
        if (err.payload === 'PENDING_CONTEXT_CHANGED') {
          pendingContextRetries++;
          if (pendingContextRetries < MAX_PENDING_CONTEXT_RETRIES) continue;
          return { ok: false, error: { code: 'TOO_MANY_REQUESTS' } };
        }
        generalAttempts++;
        const shouldRetry = isRetryableGeneralError(err.payload);
        if (shouldRetry && generalAttempts < GENERAL_RETRY_LIMIT) {
          await sleepRandomBackoff();
          continue;
        }
        return {
          ok: false,
          error: shouldRetry ? { code: 'TOO_MANY_REQUESTS' } : (err.payload as HoldError),
        };
      }
      throw err;
    }
  }

  return { ok: false, error: { code: 'TOO_MANY_REQUESTS' } };
}
