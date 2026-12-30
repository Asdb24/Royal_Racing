import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { computeDiscountedPriceMinor } from '@/modules/packages';
import { isBallotBlockingRegularSale, lockLotteriesForShare } from './ballot-gate';
import { hasUnpairedCompanion } from './hold';
import { persistPackageHoldOrder, type PackagePersistItem } from './hold-package-persist';
import {
  buildResaleReleaseInstruction,
  checkOrderRateLimit,
  countUserDayTickets,
  evaluateRaceDayOpen,
  lockOpenPaymentsForOrder,
  lockPendingOrder,
  lockPendingResaleForRelease,
  lockRaceDaysForShare,
  lockSeatsInOrder,
  MAX_PENDING_CONTEXT_RETRIES,
  pendingOrderContextMatches,
  preReadPendingOrderContext,
  readClockTimestamp,
  releaseLockedPendingOrder,
  RollbackError,
  type PendingOrderContext,
} from './hold-tx';
import { getLimits } from './limits';
import { assertNoWaitlistForStands } from './waitlist-guard';
import type { Currency, HeldPackageOrder, HoldPackageError, HoldPackageSeatsInput, Result, StandKind } from './types';

function validPackageHoldInput(input: HoldPackageSeatsInput): boolean {
  if (!isPgId(input.packageId) || input.seatIds.length === 0) return false;
  const seen = new Set<number>();
  for (const id of input.seatIds) {
    if (!isPgId(id) || seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}

function sameSorted(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

async function preReadPackageDayIds(db: Db, packageId: number): Promise<number[]> {
  const rows = await queryRows<{ race_day_id: number }>(
    db,
    sql`SELECT race_day_id FROM package_race_days WHERE package_id = ${packageId} ORDER BY race_day_id ASC`,
  );
  return rows.map((r) => Number(r.race_day_id));
}

async function lockPackageStandsForShare(
  tdb: Db,
  dayIds: readonly number[],
  standIds: readonly number[],
): Promise<Map<string, { priceMinor: number; currency: Currency; kind: StandKind; venueId: number }>> {
  if (dayIds.length === 0 || standIds.length === 0) return new Map();
  const dList = sql.join([...new Set(dayIds)].sort((a, b) => a - b).map((id) => sql`${id}::int`), sql`, `);
  const sList = sql.join([...new Set(standIds)].sort((a, b) => a - b).map((id) => sql`${id}::int`), sql`, `);
  const rows = await queryRows<{
    race_day_id: number; stand_id: number; price_minor: number; currency: Currency; kind: StandKind; venue_id: number;
  }>(
    tdb,
    sql`
      SELECT rds.race_day_id, rds.stand_id, rds.price_minor, rds.currency, st.kind, st.venue_id
      FROM race_day_stands rds
      JOIN stands st ON st.id = rds.stand_id
      WHERE rds.race_day_id IN (${dList}) AND rds.stand_id IN (${sList})
      ORDER BY rds.id ASC
      FOR SHARE OF rds
    `,
  );
  return new Map(
    rows.map((r) => [
      `${Number(r.race_day_id)}:${Number(r.stand_id)}`,
      { priceMinor: Number(r.price_minor), currency: r.currency, kind: r.kind, venueId: Number(r.venue_id) },
    ]),
  );
}

async function lockPackageUser(tdb: Db, userId: string): Promise<{ emailVerified: boolean; isDemo: boolean } | null> {
  const [row] = await queryRows<{ email_verified: boolean; is_demo: boolean }>(
    tdb,
    sql`SELECT email_verified, is_demo FROM users WHERE id = ${userId} FOR UPDATE`,
  );
  if (!row) return null;
  return { emailVerified: Boolean(row.email_verified), isDemo: Boolean(row.is_demo) };
}

async function validateAndPricePackageSeats(
  tdb: Db,
  ctx: {
    pkg: { id: number; venue_id: number; discount_bps: number };
    currentDayIds: number[];
    lockedDays: Awaited<ReturnType<typeof lockRaceDaysForShare>>;
    lotteries: Awaited<ReturnType<typeof lockLotteriesForShare>>;
    standPrices: Awaited<ReturnType<typeof lockPackageStandsForShare>>;
    lockedSeats: Awaited<ReturnType<typeof lockSeatsInOrder>>;
    seatIds: readonly number[];
    now: Date;
  },
): Promise<{ currency: Currency; items: PackagePersistItem[] }> {
  for (const lottery of ctx.lotteries) {
    if (isBallotBlockingRegularSale(lottery, ctx.now)) {
      throw new RollbackError<HoldPackageError>({ code: 'BALLOT_ONLY', raceDayId: lottery.raceDayId });
    }
  }
  const limits = await getLimits(tdb);
  if (ctx.seatIds.length > limits.ticketsPerDay) throw new RollbackError<HoldPackageError>({ code: 'INVALID_SELECTION' });
  for (const dayId of ctx.currentDayIds) {
    if (evaluateRaceDayOpen(ctx.lockedDays.get(dayId) ?? null, ctx.now, limits) !== 'OPEN') {
      throw new RollbackError<HoldPackageError>({ code: 'SALES_CLOSED', raceDayId: dayId });
    }
  }
  const seatById = new Map(ctx.lockedSeats.map((s) => [s.id, s]));
  const selectedSeats = ctx.seatIds.map((id) => seatById.get(id));
  if (selectedSeats.some((s) => !s)) throw new RollbackError<HoldPackageError>({ code: 'INVALID_SELECTION' });
  if (hasUnpairedCompanion(selectedSeats.map((s) => s!))) {
    throw new RollbackError<HoldPackageError>({ code: 'COMPANION_NEEDS_WHEELCHAIR' });
  }
  const currencies = new Set<Currency>();
  const items: PackagePersistItem[] = [];
  for (const dayId of ctx.currentDayIds) {
    for (const seat of selectedSeats) {
      const sp = ctx.standPrices.get(`${dayId}:${seat!.standId}`);
      if (!sp || sp.kind !== 'reserved' || sp.venueId !== Number(ctx.pkg.venue_id)) {
        throw new RollbackError<HoldPackageError>({ code: 'PACKAGE_UNAVAILABLE' });
      }
      const priceMinor = computeDiscountedPriceMinor(sp.priceMinor, Number(ctx.pkg.discount_bps));
      if (priceMinor <= 0) throw new RollbackError<HoldPackageError>({ code: 'PACKAGE_UNAVAILABLE' });
      currencies.add(sp.currency);
      items.push({ raceDayId: dayId, seatId: seat!.id, standId: seat!.standId, standCode: seat!.standCode, row: seat!.row, number: seat!.number, priceMinor });
    }
  }
  if (currencies.size !== 1) throw new RollbackError<HoldPackageError>({ code: 'PACKAGE_UNAVAILABLE' });
  return { currency: [...currencies][0]!, items };
}

async function lockPackageClaims(
  tdb: Db,
  pendingId: number | null,
  currentDayIds: number[],
  seatIds: readonly number[],
): Promise<void> {
  const targetPairsSql = sql.join(currentDayIds.flatMap((d) => seatIds.map((s) => sql`(${d}::int, ${s}::int)`)), sql`, `);
  await tdb.execute(
    pendingId !== null
      ? sql`SELECT race_day_id, seat_id FROM seat_claims WHERE order_id = ${pendingId} OR (race_day_id, seat_id) IN (${targetPairsSql}) ORDER BY race_day_id ASC, seat_id ASC FOR UPDATE`
      : sql`SELECT race_day_id, seat_id FROM seat_claims WHERE (race_day_id, seat_id) IN (${targetPairsSql}) ORDER BY race_day_id ASC, seat_id ASC FOR UPDATE`,
  );
}

async function checkPackageRateAndLimits(
  tdb: Db,
  userId: string,
  currentDayIds: number[],
  seatIds: readonly number[],
  now: Date,
): Promise<void> {
  if (!(await checkOrderRateLimit(tdb, userId, now))) throw new RollbackError<HoldPackageError>({ code: 'TOO_MANY_REQUESTS' });
  const limits = await getLimits(tdb);
  for (const dayId of currentDayIds) {
    const have = await countUserDayTickets(tdb, userId, dayId, now);
    if (have + seatIds.length > limits.ticketsPerDay) {
      throw new RollbackError<HoldPackageError>({ code: 'LIMIT_EXCEEDED', limit: limits.ticketsPerDay, raceDayId: dayId, have });
    }
  }
}

async function runHoldPackageAttempt(
  tdb: Db,
  input: HoldPackageSeatsInput,
  preDayIds: number[],
  preRead: PendingOrderContext | null,
): Promise<HeldPackageOrder> {
  const lockDayIds = [...new Set([...preDayIds, ...(preRead?.raceDayIds ?? [])])].sort((a, b) => a - b);
  // Canonical lock order: 1. race_days -> 2. packages -> 3. lotteries -> 4. race_day_stands -> 5. users -> 6. orders -> 7. payments -> 9. seats -> 10. seat_claims
  const lockedDays = await lockRaceDaysForShare(tdb, lockDayIds);
  const [pkg] = await queryRows<{ id: number; venue_id: number; status: string; discount_bps: number; is_demo: boolean }>(
    tdb, sql`SELECT id, venue_id, status, discount_bps, is_demo FROM packages WHERE id = ${input.packageId} FOR SHARE`,
  );
  if (!pkg || pkg.status !== 'on_sale') throw new RollbackError<HoldPackageError>({ code: 'PACKAGE_UNAVAILABLE' });
  const currentDayIds = await preReadPackageDayIds(tdb, input.packageId);
  if (!sameSorted(preDayIds, currentDayIds)) throw new RollbackError<'RETRY'>('RETRY');
  if (currentDayIds.length < 2) throw new RollbackError<HoldPackageError>({ code: 'PACKAGE_UNAVAILABLE' });
  const lotteries = await lockLotteriesForShare(tdb, currentDayIds);
  const seatMeta = await queryRows<{ stand_id: number; venue_id: number; kind: StandKind }>(
    tdb, sql`SELECT DISTINCT s.stand_id, st.venue_id, st.kind FROM seats s JOIN stands st ON st.id = s.stand_id WHERE s.id IN (${sql.join(input.seatIds.map((id) => sql`${id}::int`), sql`, `)})`,
  );
  if (seatMeta.length === 0 || seatMeta.some((m) => m.kind !== 'reserved' || Number(m.venue_id) !== Number(pkg.venue_id))) {
    throw new RollbackError<HoldPackageError>({ code: 'INVALID_SELECTION' });
  }
  const standPrices = await lockPackageStandsForShare(tdb, currentDayIds, seatMeta.map((m) => Number(m.stand_id)));
  const user = await lockPackageUser(tdb, input.userId);
  if (!user) throw new RollbackError<HoldPackageError>({ code: 'EMAIL_NOT_VERIFIED' });
  if (Boolean(user.isDemo) !== Boolean(pkg.is_demo)) throw new RollbackError<HoldPackageError>({ code: 'FORBIDDEN' });
  if (!user.emailVerified) throw new RollbackError<HoldPackageError>({ code: 'EMAIL_NOT_VERIFIED' });
  const pending = await lockPendingOrder(tdb, input.userId);
  if (!pendingOrderContextMatches(preRead, pending?.context ?? null)) throw new RollbackError<'RETRY'>('RETRY');
  const standIds = seatMeta.map((m) => Number(m.stand_id));
  await assertNoWaitlistForStands(
    tdb,
    currentDayIds.flatMap((raceDayId) => standIds.map((standId) => ({ raceDayId, standId }))),
    { actorIsDemo: user.isDemo },
  );
  const openPayments = pending ? await lockOpenPaymentsForOrder(tdb, pending.id) : [];
  const lockedSeats = await lockSeatsInOrder(tdb, [...(pending?.seatIds ?? []), ...input.seatIds]);
  // Step 10 before steps 11 & 13 so canonical order holds when releasing a pending resale order.
  await lockPackageClaims(tdb, pending?.id ?? null, currentDayIds, input.seatIds);
  const lockedResale = await lockPendingResaleForRelease(tdb, pending);
  const now = await readClockTimestamp(tdb);
  const { currency, items } = await validateAndPricePackageSeats(tdb, {
    pkg, currentDayIds, lockedDays, lotteries, standPrices, lockedSeats, seatIds: input.seatIds, now,
  });
  const limits = await getLimits(tdb);
  const resaleRelease = buildResaleReleaseInstruction(lockedResale, lockedDays, now, limits);
  await releaseLockedPendingOrder(tdb, pending, now, openPayments, { resaleRelease });
  await checkPackageRateAndLimits(tdb, input.userId, currentDayIds, input.seatIds, now);
  const orderedDays = currentDayIds.map((id) => ({ id, firstRaceAt: lockedDays.get(id)!.firstRaceAt })).sort((a, b) => a.firstRaceAt.getTime() - b.firstRaceAt.getTime() || a.id - b.id);
  return persistPackageHoldOrder(tdb, {
    userId: input.userId, packageId: Number(pkg.id), earliestRaceDayId: orderedDays[0]!.id,
    raceDayIds: orderedDays.map((d) => d.id), locale: input.locale, isDemo: Boolean(user.isDemo), now,
    expiresAt: new Date(Math.min(now.getTime() + limits.holdMinutes * 60_000, orderedDays[0]!.firstRaceAt.getTime())),
    currency, items,
  });
}

export async function holdPackageSeats(
  db: Db,
  input: HoldPackageSeatsInput,
): Promise<Result<HeldPackageOrder, HoldPackageError>> {
  if (!validPackageHoldInput(input)) return { ok: false, error: { code: 'INVALID_SELECTION' } };
  for (let attempt = 1; attempt <= MAX_PENDING_CONTEXT_RETRIES; attempt++) {
    const preDayIds = await preReadPackageDayIds(db, input.packageId);
    const preRead = await preReadPendingOrderContext(db, input.userId);
    if (preDayIds.length < 2) return { ok: false, error: { code: 'PACKAGE_UNAVAILABLE' } };
    try {
      const value = await db.transaction((tx) => runHoldPackageAttempt(tx as unknown as Db, input, preDayIds, preRead));
      return { ok: true, value };
    } catch (err) {
      if (err instanceof RollbackError) {
        if (err.payload === 'RETRY') {
          if (attempt < MAX_PENDING_CONTEXT_RETRIES) continue;
          return { ok: false, error: { code: 'TOO_MANY_REQUESTS' } };
        }
        return { ok: false, error: err.payload as HoldPackageError };
      }
      throw err;
    }
  }
  return { ok: false, error: { code: 'TOO_MANY_REQUESTS' } };
}
