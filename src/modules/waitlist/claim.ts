import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import {
  evaluateRaceDayOpen,
  getLimits,
  isBallotBlockingRegularSale,
  lockLotteryForShare,
  lockRaceDaysForShare,
  lockRaceDayStandsForShare,
  lockUserForHoldWithMeta,
  preReadPendingOrderContext,
  type Currency,
  type HeldOrder,
  type PendingOrderContext,
  type Result,
} from '@/modules/booking';
import {
  buildResaleReleaseInstruction,
  lockOpenPaymentsForOrder,
  lockPendingOrder,
  lockPendingResaleForRelease,
  lockSeatsInOrder,
  MAX_PENDING_CONTEXT_RETRIES,
  pendingOrderContextMatches,
  readClockTimestamp,
} from '@/modules/booking/hold-tx';
import { checkDemoWaitlistAction } from '@/modules/demo';
import { ClaimRollback, persistClaimOrder } from './claim-persist';
import type { ClaimWaitlistError, ClaimWaitlistOfferInput } from './types';

interface OfferRef {
  raceDayId: number;
  standId: number;
  userId: string | null;
}

interface LockedClaimEntry {
  id: number;
  race_day_id: number;
  stand_id: number;
  user_id: string | null;
  quantity: number;
  status: string;
  offered_price_minor: number | null;
  currency: Currency;
  offer_expires_at: Date | string | null;
  is_demo: boolean;
}

async function lockClaimContext(
  tdb: Db,
  ref: OfferRef,
  input: ClaimWaitlistOfferInput,
  preRead: PendingOrderContext | null,
) {
  // Canonical lock order: 1. race_days -> 3. lotteries -> 4. race_day_stands -> 5. users -> 6. orders -> 7. payments -> 9. seats -> 10. seat_claims -> 14. waitlist_entries
  const lockedDays = await lockRaceDaysForShare(tdb, [ref.raceDayId, ...(preRead?.raceDayIds ?? [])]);
  const lockedDay = lockedDays.get(ref.raceDayId) ?? null;
  const lottery = await lockLotteryForShare(tdb, ref.raceDayId);
  await lockRaceDayStandsForShare(tdb, [{ raceDayId: ref.raceDayId, standId: ref.standId }]);
  const user = await lockUserForHoldWithMeta(tdb, input.userId);
  if (!user?.emailVerified) throw new ClaimRollback({ code: 'EMAIL_NOT_VERIFIED' });

  const pending = await lockPendingOrder(tdb, input.userId);
  if (!pendingOrderContextMatches(preRead, pending?.context ?? null)) {
    throw new ClaimRollback('PENDING_CONTEXT_CHANGED');
  }
  const openPayments = pending ? await lockOpenPaymentsForOrder(tdb, pending.id) : [];
  const offerSeatsPre = await queryRows<{ seat_id: number }>(
    tdb,
    sql`SELECT seat_id FROM seat_claims WHERE waitlist_entry_id = ${input.entryId} AND state = 'waitlist_held' ORDER BY seat_id ASC`,
  );
  const allSeatIds = [...(pending?.seatIds ?? []), ...offerSeatsPre.map((r) => Number(r.seat_id))];
  const lockedSeats = await lockSeatsInOrder(tdb, allSeatIds);
  const claimRows = await queryRows<{ race_day_id: number; seat_id: number; state: string; waitlist_entry_id: number | null }>(
    tdb,
    sql`
      SELECT race_day_id, seat_id, state, waitlist_entry_id FROM seat_claims
      WHERE (waitlist_entry_id = ${input.entryId} AND state = 'waitlist_held')
         OR (${pending ? sql`order_id = ${pending.id} AND state = 'held'` : sql`false`})
      ORDER BY race_day_id ASC, seat_id ASC FOR UPDATE
    `,
  );
  // Steps 11 & 13 before step 14 (waitlist_entries)
  const lockedResale = await lockPendingResaleForRelease(tdb, pending);
  const [entry] = await queryRows<LockedClaimEntry>(
    tdb,
    sql`
      SELECT id, race_day_id, stand_id, user_id, quantity, status, offered_price_minor, currency, offer_expires_at, is_demo
      FROM waitlist_entries WHERE id = ${input.entryId} FOR UPDATE
    `,
  );
  const now = await readClockTimestamp(tdb);
  return { lockedDays, lockedDay, lottery, user, pending, openPayments, lockedSeats, claimRows, lockedResale, entry, now };
}

function validateClaimEntry(
  ctx: Awaited<ReturnType<typeof lockClaimContext>>,
  input: ClaimWaitlistOfferInput,
  limits: Awaited<ReturnType<typeof getLimits>>,
) {
  const { entry, user, lockedDay, lottery, now } = ctx;
  if (!entry || entry.user_id !== input.userId) throw new ClaimRollback({ code: 'NOT_FOUND' });
  if (checkDemoWaitlistAction({ isDemo: user.isDemo }, 'claimWaitlistOffer', { targetIsDemo: entry.is_demo === true }) !== 'ALLOW') {
    throw new ClaimRollback({ code: 'FORBIDDEN' });
  }
  if (entry.status === 'expired') throw new ClaimRollback({ code: 'OFFER_EXPIRED' });
  if (entry.status !== 'offered' || !entry.offer_expires_at || entry.offered_price_minor === null) {
    throw new ClaimRollback({ code: 'NOT_FOUND' });
  }
  const expiresAt = new Date(entry.offer_expires_at);
  if (expiresAt.getTime() <= now.getTime()) throw new ClaimRollback({ code: 'OFFER_EXPIRED' });
  if (evaluateRaceDayOpen(lockedDay, now, limits) !== 'OPEN' || isBallotBlockingRegularSale(lottery, now)) {
    throw new ClaimRollback({ code: 'SALES_CLOSED' });
  }
  const offerSeatIds = ctx.claimRows
    .filter((c) => Number(c.waitlist_entry_id) === input.entryId && c.state === 'waitlist_held')
    .map((c) => Number(c.seat_id))
    .sort((a, b) => a - b);
  if (offerSeatIds.length !== Number(entry.quantity)) throw new ClaimRollback({ code: 'OFFER_EXPIRED' });
  return { entry, expiresAt, offerSeatIds };
}

async function runClaimTx(
  tdb: Db,
  ref: OfferRef,
  input: ClaimWaitlistOfferInput,
  preRead: PendingOrderContext | null,
): Promise<HeldOrder> {
  const ctx = await lockClaimContext(tdb, ref, input, preRead);
  const limits = await getLimits(tdb);
  const validated = validateClaimEntry(ctx, input, limits);
  const pendingFilter = ctx.pending ? sql`AND (order_id IS NULL OR order_id <> ${ctx.pending.id})` : sql``;
  const resalePendingFilter = ctx.pending ? sql`AND rl.held_by_order_id <> ${ctx.pending.id}` : sql``;
  const nowIso = ctx.now.toISOString();
  const [haveRow] = await queryRows<{ c: number }>(
    tdb,
    sql`
      SELECT (
        (SELECT count(*)::int FROM seat_claims
          WHERE user_id = ${input.userId}
            AND race_day_id = ${Number(validated.entry.race_day_id)}
            AND (state = 'sold' OR expires_at > ${nowIso}::timestamptz)
            AND (waitlist_entry_id IS NULL OR waitlist_entry_id <> ${input.entryId})
            ${pendingFilter})
        +
        (SELECT count(*)::int FROM resale_listings rl
          JOIN orders o ON o.id = rl.held_by_order_id
          WHERE o.user_id = ${input.userId}
            AND rl.race_day_id = ${Number(validated.entry.race_day_id)}
            AND rl.status = 'held'
            AND rl.hold_expires_at > ${nowIso}::timestamptz
            AND o.status = 'pending'
            ${resalePendingFilter})
      ) AS c
    `,
  );
  const have = Number(haveRow?.c ?? 0);
  if (have + Number(validated.entry.quantity) > limits.ticketsPerDay) {
    throw new ClaimRollback({ code: 'LIMIT_EXCEEDED', limit: limits.ticketsPerDay, have });
  }
  const resaleRelease = buildResaleReleaseInstruction(ctx.lockedResale, ctx.lockedDays, ctx.now, limits);
  return persistClaimOrder(tdb, {
    input,
    raceDayId: Number(validated.entry.race_day_id),
    standId: Number(validated.entry.stand_id),
    quantity: Number(validated.entry.quantity),
    priceMinor: Number(validated.entry.offered_price_minor),
    currency: validated.entry.currency,
    expiresAt: validated.expiresAt,
    offerSeatIds: validated.offerSeatIds,
    now: ctx.now,
    userIsDemo: ctx.user.isDemo,
    holdExtensions: limits.holdExtensions,
    pending: ctx.pending,
    openPayments: ctx.openPayments,
    lockedSeats: ctx.lockedSeats,
    resaleRelease,
  });
}

export async function claimWaitlistOffer(
  db: Db,
  input: ClaimWaitlistOfferInput,
): Promise<Result<HeldOrder, ClaimWaitlistError>> {
  if (!input.userId || !isPgId(input.entryId)) return { ok: false, error: { code: 'NOT_FOUND' } };
  const [ref] = await queryRows<{ race_day_id: number; stand_id: number; user_id: string | null }>(
    db,
    sql`SELECT race_day_id, stand_id, user_id FROM waitlist_entries WHERE id = ${input.entryId}`,
  );
  if (!ref || ref.user_id !== input.userId) return { ok: false, error: { code: 'NOT_FOUND' } };
  for (let attempt = 1; attempt <= MAX_PENDING_CONTEXT_RETRIES; attempt++) {
    const preRead = await preReadPendingOrderContext(db, input.userId);
    try {
      const order = await db.transaction((tx) =>
        runClaimTx(
          tx as unknown as Db,
          { raceDayId: Number(ref.race_day_id), standId: Number(ref.stand_id), userId: ref.user_id },
          input,
          preRead,
        ),
      );
      return { ok: true, value: order };
    } catch (err) {
      if (err instanceof ClaimRollback) {
        if (err.payload === 'PENDING_CONTEXT_CHANGED') {
          if (attempt < MAX_PENDING_CONTEXT_RETRIES) continue;
          return { ok: false, error: { code: 'TOO_MANY_REQUESTS' } };
        }
        return { ok: false, error: err.payload };
      }
      throw err;
    }
  }
  return { ok: false, error: { code: 'TOO_MANY_REQUESTS' } };
}