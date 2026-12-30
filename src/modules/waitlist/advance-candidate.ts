import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import {
  countUserDayTickets,
  evaluateRaceDayOpen,
  getLimits,
  getPhase7Limits,
  isBallotBlockingRegularSale,
  lockLotteryForShare,
  lockRaceDayForShare,
} from '@/modules/booking';
import { enqueue } from '@/modules/outbox';
import {
  countBuyableFreeSeats,
  writeOfferClaimsAndEntry,
} from './advance-candidate-write';
import { closeWaitlistForStandTx } from './advance-expire';
import { pickWaitlistSeats } from './seat-picker';
import type { AdvanceStoppedReason } from './types';

export interface AdvanceCandidateResult {
  progressed: boolean;
  offered: number;
  skippedLimit: number;
  cancelled: number;
  expiredWaiting: number;
  stoppedReason?: AdvanceStoppedReason;
}

interface HeadRow {
  id: number;
  user_id: string | null;
  quantity: number;
  is_demo: boolean;
}

interface OfferContext {
  raceDayId: number;
  standId: number;
  head: HeadRow;
  userId: string;
  priceMinor: number;
  firstRaceAt: Date;
  salesCloseMinutes: number;
  offerMinutes: number;
}

export const NO_PROGRESS = (stoppedReason: AdvanceStoppedReason): AdvanceCandidateResult => ({
  progressed: false,
  offered: 0,
  skippedLimit: 0,
  cancelled: 0,
  expiredWaiting: 0,
  stoppedReason,
});

async function readClock(tdb: Db): Promise<Date> {
  const [row] = await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`);
  return new Date(row!.now);
}

async function findHeadCandidate(
  tdb: Db,
  raceDayId: number,
  standId: number,
  preferDemo: boolean | undefined,
): Promise<HeadRow | null> {
  const realmWhere =
    preferDemo === true
      ? sql`AND is_demo = true
        AND NOT EXISTS (
          SELECT 1 FROM waitlist_entries w2
          WHERE w2.race_day_id = ${raceDayId}
            AND w2.stand_id = ${standId}
            AND w2.status = 'waiting'
            AND w2.is_demo = false
        )`
      : preferDemo === false
        ? sql`AND is_demo = false`
        : sql``;
  const rows = await queryRows<HeadRow>(
    tdb,
    sql`
      SELECT id, user_id, quantity, is_demo
      FROM waitlist_entries
      WHERE race_day_id = ${raceDayId}
        AND stand_id = ${standId}
        AND status = 'waiting'
        ${realmWhere}
      ORDER BY is_demo ASC, id ASC
      LIMIT 1
    `,
  );
  const head = rows[0];
  if (!head) return null;
  return {
    id: Number(head.id),
    user_id: head.user_id,
    quantity: Number(head.quantity),
    is_demo: head.is_demo === true,
  };
}

async function transitionHeadWithoutOffer(
  tdb: Db,
  headId: number,
  nextStatus: 'cancelled' | 'skipped_limit',
  nowIso: string,
  skipLimit?: number,
): Promise<boolean> {
  const updated = await queryRows<{ id: number }>(
    tdb,
    sql`
      UPDATE waitlist_entries
      SET status = ${nextStatus}::waitlist_status, resolved_at = ${nowIso}::timestamptz
      WHERE id = ${headId} AND status = 'waiting'
      RETURNING id
    `,
  );
  if (updated.length === 0) return false;
  if (nextStatus === 'skipped_limit') {
    await enqueue(tdb, {
      kind: 'waitlist_skipped_mail',
      payload: { entryId: headId, limit: skipLimit ?? 0 },
      dedupeKey: `waitlist_skipped_mail:${headId}`,
    });
  }
  return true;
}

async function lockAndOfferSeats(tdb: Db, ctx: OfferContext): Promise<AdvanceCandidateResult> {
  const nowBeforePick = await readClock(tdb);
  const picked = await pickWaitlistSeats(tdb, {
    raceDayId: ctx.raceDayId,
    standId: ctx.standId,
    quantity: ctx.head.quantity,
    now: nowBeforePick,
  });
  if (!picked) {
    const freeCount = await countBuyableFreeSeats(tdb, ctx.raceDayId, ctx.standId, nowBeforePick);
    return NO_PROGRESS(freeCount > 0 ? 'head_needs_more' : 'no_free_seats');
  }
  const seatList = sql.join(picked.seatIds.map((id) => sql`${id}::int`), sql`, `);
  await tdb.execute(sql`SELECT id FROM seats WHERE id IN (${seatList}) ORDER BY id ASC FOR NO KEY UPDATE`);
  const now = await readClock(tdb);
  const cutoffMs = ctx.firstRaceAt.getTime() - ctx.salesCloseMinutes * 60_000;
  const offerExpiresAt = new Date(Math.min(now.getTime() + ctx.offerMinutes * 60_000, cutoffMs));
  if (offerExpiresAt.getTime() <= now.getTime()) {
    const closed = await closeWaitlistForStandTx(tdb, ctx.raceDayId, ctx.standId, 'expired', { alreadyLockedStand: true });
    return { progressed: false, offered: 0, skippedLimit: 0, ...closed, stoppedReason: 'sales_closed' };
  }
  await writeOfferClaimsAndEntry(
    tdb,
    {
      raceDayId: ctx.raceDayId,
      headId: ctx.head.id,
      headQuantity: ctx.head.quantity,
      userId: ctx.userId,
      priceMinor: ctx.priceMinor,
      offerMinutes: ctx.offerMinutes,
    },
    picked.seatIds,
    picked.includesWheelchairSeats,
    now,
    offerExpiresAt,
  );
  return { progressed: true, offered: 1, skippedLimit: 0, cancelled: 0, expiredWaiting: 0 };
}

async function evaluateHeadEligibility(
  tdb: Db,
  raceDayId: number,
  head: HeadRow,
  ticketsPerDay: number,
  now: Date,
): Promise<AdvanceCandidateResult | null> {
  const nowIso = now.toISOString();
  if (!head.user_id) {
    const done = await transitionHeadWithoutOffer(tdb, head.id, 'cancelled', nowIso);
    return { progressed: true, offered: 0, skippedLimit: 0, cancelled: done ? 1 : 0, expiredWaiting: 0 };
  }
  const [user] = await queryRows<{ email_verified: boolean; is_demo: boolean }>(
    tdb,
    sql`SELECT email_verified, is_demo FROM users WHERE id = ${head.user_id} FOR UPDATE`,
  );
  if (!user || !user.email_verified || (user.is_demo === true) !== head.is_demo) {
    const done = await transitionHeadWithoutOffer(tdb, head.id, 'cancelled', nowIso);
    return { progressed: true, offered: 0, skippedLimit: 0, cancelled: done ? 1 : 0, expiredWaiting: 0 };
  }
  const afterLockNow = await readClock(tdb);
  const have = await countUserDayTickets(tdb, head.user_id, raceDayId, afterLockNow);
  if (have + head.quantity > ticketsPerDay) {
    const done = await transitionHeadWithoutOffer(tdb, head.id, 'skipped_limit', afterLockNow.toISOString(), ticketsPerDay);
    return { progressed: true, offered: 0, skippedLimit: done ? 1 : 0, cancelled: 0, expiredWaiting: 0 };
  }
  return null;
}

/** Throws `CandidateRollback` when the seats were lost after picking, so the caller's transaction undoes every claim. */
export async function advanceOneCandidateTx(
  tdb: Db,
  raceDayId: number,
  standId: number,
  opts?: { isDemo?: boolean },
): Promise<AdvanceCandidateResult> {
  // Canonical lock order: 1. race_days (SHARE) -> 3. lotteries (SHARE) -> 4. race_day_stands (UPDATE) -> 5. users (1 user UPDATE) -> 9. seats -> 10. seat_claims -> 14. waitlist_entries
  const day = await lockRaceDayForShare(tdb, raceDayId);
  const lottery = await lockLotteryForShare(tdb, raceDayId);
  const [standPrice] = await queryRows<{ price_minor: number }>(
    tdb,
    sql`SELECT price_minor FROM race_day_stands WHERE race_day_id = ${raceDayId} AND stand_id = ${standId} FOR UPDATE`,
  );
  const now = await readClock(tdb);
  const limits = await getLimits(tdb);
  const phase7 = await getPhase7Limits(tdb);
  if (!day || !standPrice || evaluateRaceDayOpen(day, now, limits) !== 'OPEN') {
    const terminalStatus = day?.status === 'cancelled' ? 'cancelled' : 'expired';
    const closed = await closeWaitlistForStandTx(tdb, raceDayId, standId, terminalStatus, { alreadyLockedStand: true });
    return { progressed: false, offered: 0, skippedLimit: 0, ...closed, stoppedReason: 'sales_closed' };
  }
  if (isBallotBlockingRegularSale(lottery, now)) return NO_PROGRESS('ballot_only');
  const head = await findHeadCandidate(tdb, raceDayId, standId, opts?.isDemo);
  if (!head) return NO_PROGRESS('empty_queue');
  const rejected = await evaluateHeadEligibility(tdb, raceDayId, head, limits.ticketsPerDay, now);
  if (rejected) return rejected;
  return lockAndOfferSeats(tdb, {
    raceDayId,
    standId,
    head,
    userId: head.user_id!,
    priceMinor: Number(standPrice.price_minor),
    firstRaceAt: day.firstRaceAt,
    salesCloseMinutes: limits.salesCloseMinutes,
    offerMinutes: phase7.waitlistOfferMinutes,
  });
}