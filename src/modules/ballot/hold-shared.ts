import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import {
  lockLotteryForShare,
  lockRaceDaysForShare,
  type PendingOrderContext,
} from '@/modules/booking';
import {
  lockOpenPaymentsForOrder,
  lockPendingOrder,
  lockPendingResaleForRelease,
  lockSeatsInOrder,
  pendingOrderContextMatches,
  readClockTimestamp,
  RollbackError,
} from '@/modules/booking/hold-tx';
import type { BallotHoldError, LotteryEntryStatus } from './types';

export async function lockBallotHoldContext(
  tdb: Db,
  userId: string,
  refRaceDayId: number,
  seatIdsToLock: readonly number[],
  preRead: PendingOrderContext | null,
) {
  // Canonical lock order: race_days (1) -> lotteries (3) -> users (5) -> orders (6) -> payments (7) -> seats (9)
  const lockedDays = await lockRaceDaysForShare(tdb, [refRaceDayId, ...(preRead?.raceDayIds ?? [])]);
  const lockedDay = lockedDays.get(refRaceDayId) ?? null;
  const lottery = await lockLotteryForShare(tdb, refRaceDayId);
  const userRows = await queryRows<{ email_verified: boolean; is_demo: boolean }>(
    tdb,
    sql`SELECT email_verified, is_demo FROM users WHERE id = ${userId} FOR UPDATE`,
  );
  const user = userRows[0];
  if (!user || !user.email_verified) {
    throw new RollbackError<BallotHoldError>({ code: 'EMAIL_NOT_VERIFIED' });
  }
  const pending = await lockPendingOrder(tdb, userId);
  if (!pendingOrderContextMatches(preRead, pending?.context ?? null)) {
    throw new RollbackError<'PENDING_CONTEXT_CHANGED'>('PENDING_CONTEXT_CHANGED');
  }
  // Canonical lock order: race_days (1) -> lotteries (3) -> users (5) -> orders (6) -> payments (7) -> seats (9) -> seat_claims (10) -> tickets (11) -> resale_listings (13)
  const openPayments = pending ? await lockOpenPaymentsForOrder(tdb, pending.id) : [];
  const lockedSeats = await lockSeatsInOrder(tdb, [...(pending?.seatIds ?? []), ...seatIdsToLock]);
  if (pending && pending.context.resaleListingId !== null) {
    await tdb.execute(sql`SELECT race_day_id, seat_id FROM seat_claims WHERE order_id = ${pending.id} AND state = 'held' ORDER BY race_day_id, seat_id FOR UPDATE`);
  }
  const lockedResale = await lockPendingResaleForRelease(tdb, pending);
  return { lockedDays, lockedDay, lottery, user, pending, openPayments, lockedSeats, lockedResale };
}

export async function lockAndValidateBallotEntry(
  tdb: Db,
  input: {
    userId: string;
    entryId: number;
    refRaceDayId: number;
    userIsDemo: boolean;
    lottery: Awaited<ReturnType<typeof lockLotteryForShare>>;
    requestedCount: number;
  },
): Promise<{ id: number; standId: number; quantity: number; claimEndsMs: number; now: Date }> {
  // Step 15 lock MUST precede clock_timestamp().
  const entry = (
    await queryRows<{
      id: number; lottery_id: number; race_day_id: number; stand_id: number;
      user_id: string | null; quantity: number; status: LotteryEntryStatus;
      claim_expires_at: Date | string | null; is_demo: boolean;
    }>(
      tdb,
      sql`
        SELECT id, lottery_id, race_day_id, stand_id, user_id, quantity, status, claim_expires_at, is_demo
        FROM lottery_entries
        WHERE id = ${input.entryId}
        FOR UPDATE
      `,
    )
  )[0];
  const now = await readClockTimestamp(tdb);
  if (
    !entry || entry.user_id !== input.userId || Number(entry.race_day_id) !== input.refRaceDayId ||
    !input.lottery || Number(entry.lottery_id) !== input.lottery.id ||
    Boolean(entry.is_demo) !== input.userIsDemo || Boolean(input.lottery.isDemo) !== input.userIsDemo
  ) {
    throw new RollbackError<BallotHoldError>({ code: 'BALLOT_ENTRY_INVALID' });
  }
  if (entry.status === 'claimed') throw new RollbackError<BallotHoldError>({ code: 'BALLOT_ALREADY_CLAIMED' });
  if (entry.status !== 'won') throw new RollbackError<BallotHoldError>({ code: 'BALLOT_ENTRY_INVALID' });
  const claimExpiresMs = entry.claim_expires_at ? new Date(entry.claim_expires_at).getTime() : 0;
  const lotteryEndsMs = input.lottery.claimEndsAt ? input.lottery.claimEndsAt.getTime() : 0;
  if (
    input.lottery.status !== 'claim_window' ||
    claimExpiresMs <= now.getTime() ||
    lotteryEndsMs <= now.getTime()
  ) {
    throw new RollbackError<BallotHoldError>({ code: 'BALLOT_WINDOW_EXPIRED' });
  }
  if (input.requestedCount > Number(entry.quantity)) {
    throw new RollbackError<BallotHoldError>({ code: 'BALLOT_QUANTITY_EXCEEDED' });
  }
  return {
    id: Number(entry.id),
    standId: Number(entry.stand_id),
    quantity: Number(entry.quantity),
    claimEndsMs: Math.min(claimExpiresMs, lotteryEndsMs),
    now,
  };
}
