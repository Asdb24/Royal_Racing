import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import {
  getLimits,
  preReadPendingOrderContext,
  type HeldOrder,
  type PendingOrderContext,
  type StandCode,
} from '@/modules/booking';
import {
  buildResaleReleaseInstruction,
  checkOrderRateLimit,
  countUserDayTickets,
  evaluateRaceDayOpen,
  loadStandPrices,
  MAX_PENDING_CONTEXT_RETRIES,
  persistHoldOrder,
  releaseLockedPendingOrder,
  RollbackError,
} from '@/modules/booking/hold-tx';
import { lockAndValidateBallotEntry, lockBallotHoldContext } from './hold-shared';
import type { BallotHoldError, BallotHoldResult, HoldBallotGeneralInput } from './types';

const GENERAL_RETRY_LIMIT = 5;

function sleepRandomBackoff(): Promise<void> {
  const ms = 10 + crypto.randomInt(41);
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pickGeneralSeats(tdb: Db, raceDayId: number, standId: number, count: number, nowIso: string) {
  const picked = await queryRows<{ id: number; stand_code: StandCode; row: string; number: number }>(
    tdb,
    sql`
      SELECT s.id, st.code AS stand_code, s.row, s.number
      FROM seats s JOIN stands st ON st.id = s.stand_id
      WHERE s.stand_id = ${standId}
        AND NOT EXISTS (
          SELECT 1 FROM seat_claims sc WHERE sc.race_day_id = ${raceDayId} AND sc.seat_id = s.id
            AND (sc.state IN ('sold', 'waitlist_held') OR sc.expires_at > ${nowIso}::timestamptz)
        )
      ORDER BY s.id LIMIT ${count} FOR NO KEY UPDATE OF s SKIP LOCKED
    `,
  );
  if (picked.length < count) {
    const [freeRow] = await queryRows<{ c: number }>(
      tdb,
      sql`SELECT count(*)::int AS c FROM seats s WHERE s.stand_id = ${standId} AND NOT EXISTS (SELECT 1 FROM seat_claims sc WHERE sc.race_day_id = ${raceDayId} AND sc.seat_id = s.id AND (sc.state IN ('sold', 'waitlist_held') OR sc.expires_at > ${nowIso}::timestamptz))`,
    );
    throw new RollbackError<BallotHoldError | 'RETRY'>(Number(freeRow?.c ?? 0) < count ? { code: 'SOLD_OUT' } : 'RETRY');
  }
  return picked;
}

async function runHoldBallotGeneralTx(
  tdb: Db, refRaceDayId: number, input: HoldBallotGeneralInput, preRead: PendingOrderContext | null,
): Promise<HeldOrder> {
  const ctx = await lockBallotHoldContext(tdb, input.userId, refRaceDayId, [], preRead);
  const entry = await lockAndValidateBallotEntry(tdb, {
    userId: input.userId, entryId: input.entryId, refRaceDayId,
    userIsDemo: Boolean(ctx.user.is_demo), lottery: ctx.lottery, requestedCount: input.count,
  });
  const now = entry.now;
  if (input.standId !== entry.standId) throw new RollbackError<BallotHoldError>({ code: 'BALLOT_WRONG_STAND' });
  const limits = await getLimits(tdb);
  if (evaluateRaceDayOpen(ctx.lockedDay, now, limits) !== 'OPEN') throw new RollbackError<BallotHoldError>({ code: 'SALES_CLOSED' });
  if (input.count > limits.ticketsPerDay) throw new RollbackError<BallotHoldError>({ code: 'INVALID_SELECTION' });
  const priceInfo = (await loadStandPrices(tdb, refRaceDayId, [input.standId])).get(input.standId);
  if (!priceInfo || priceInfo.kind !== 'general') throw new RollbackError<BallotHoldError>({ code: 'INVALID_SELECTION' });
  const resaleRelease = buildResaleReleaseInstruction(ctx.lockedResale, ctx.lockedDays, now, limits);
  await releaseLockedPendingOrder(tdb, ctx.pending, now, ctx.openPayments, { resaleRelease });
  if (!(await checkOrderRateLimit(tdb, input.userId, now))) throw new RollbackError<BallotHoldError>({ code: 'TOO_MANY_REQUESTS' });
  const have = await countUserDayTickets(tdb, input.userId, refRaceDayId, now);
  if (have + input.count > limits.ticketsPerDay) {
    throw new RollbackError<BallotHoldError>({ code: 'LIMIT_EXCEEDED', limit: limits.ticketsPerDay, have });
  }
  const picked = await pickGeneralSeats(tdb, refRaceDayId, input.standId, input.count, now.toISOString());
  const expiresAt = new Date(Math.min(now.getTime() + limits.holdMinutes * 60_000, entry.claimEndsMs, ctx.lockedDay!.firstRaceAt.getTime()));
  return persistHoldOrder(tdb, {
    userId: input.userId, raceDayId: refRaceDayId, locale: input.locale, now, expiresAt,
    currency: priceInfo.currency, lotteryEntryId: entry.id,
    items: picked.map((s) => ({ seatId: Number(s.id), standId: input.standId, standCode: s.stand_code, row: s.row, number: Number(s.number), priceMinor: priceInfo.priceMinor })),
  });
}

export async function holdBallotGeneral(db: Db, input: HoldBallotGeneralInput): Promise<BallotHoldResult> {
  if (!input.userId || !isPgId(input.entryId) || !isPgId(input.standId) || !Number.isInteger(input.count) || input.count < 1) {
    return { ok: false, error: { code: 'INVALID_SELECTION' } };
  }
  const ref = (await queryRows<{ race_day_id: number; user_id: string | null }>(
    db, sql`SELECT race_day_id, user_id FROM lottery_entries WHERE id = ${input.entryId}`,
  ))[0];
  if (!ref || ref.user_id !== input.userId) return { ok: false, error: { code: 'BALLOT_ENTRY_INVALID' } };
  let attempts = 0;
  let contextRetries = 0;
  while (attempts < GENERAL_RETRY_LIMIT) {
    const preRead = await preReadPendingOrderContext(db, input.userId);
    try {
      const order = await db.transaction((tx) => runHoldBallotGeneralTx(tx as unknown as Db, Number(ref.race_day_id), input, preRead));
      return { ok: true, value: order };
    } catch (err) {
      if (err instanceof RollbackError) {
        if (err.payload === 'PENDING_CONTEXT_CHANGED') {
          contextRetries++;
          if (contextRetries < MAX_PENDING_CONTEXT_RETRIES) continue;
          return { ok: false, error: { code: 'TOO_MANY_REQUESTS' } };
        }
        attempts++;
        const retryable = err.payload === 'RETRY' || (typeof err.payload === 'object' && err.payload !== null && (err.payload as { code?: string }).code === 'SEATS_TAKEN');
        if (retryable && attempts < GENERAL_RETRY_LIMIT) { await sleepRandomBackoff(); continue; }
        return { ok: false, error: retryable ? { code: 'TOO_MANY_REQUESTS' } : (err.payload as BallotHoldError) };
      }
      throw err;
    }
  }
  return { ok: false, error: { code: 'TOO_MANY_REQUESTS' } };
}
