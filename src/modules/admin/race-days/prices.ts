import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { raceDays, raceDayStands, stands } from '@/db/schema';
import { lockLotteryForShare } from '@/modules/booking';
import { checkDemoAdminAction, isRaceDayStatusProtectedFromDemo } from '@/modules/demo';
import { isVenueCurrencyFkError } from '@/importer/venue-currency-fk';
import type { Result, Viewer } from '@/modules/identity';
import { lockAndVerifyActor, requireActor } from '@/modules/access';
import { recordAudit } from '../audit';
import type { Currency, RaceDayStatus, StandPriceInput, UpdatePricesError } from '../types';
import { MAX_PRICE_MINOR } from './money';
import { checkPackageDiscountFloor, lockPackagesForRaceDay, type DraftPackageWarning } from './prices-packages';

class PricesRollbackError extends Error {
  readonly payload: UpdatePricesError;
  constructor(payload: UpdatePricesError) {
    super('Prices rollback');
    this.payload = payload;
  }
}

export interface UpdateStandPricesResult {
  version: number;
  changedCount: number;
  warnings?: DraftPackageWarning[];
}

function validatePriceList(
  prices: readonly StandPriceInput[],
  validStandIds: ReadonlySet<number>,
  currency: Currency,
): number[] {
  const invalid: number[] = [];
  const seen = new Set<number>();
  const maxMinor = MAX_PRICE_MINOR[currency];

  const sortedPrices = [...prices].sort((a, b) => a.standId - b.standId);
  for (const item of sortedPrices) {
    if (
      !Number.isInteger(item.standId) ||
      item.standId <= 0 ||
      seen.has(item.standId) ||
      !validStandIds.has(item.standId) ||
      !Number.isInteger(item.priceMinor) ||
      item.priceMinor <= 0 ||
      item.priceMinor > maxMinor
    ) {
      invalid.push(item.standId);
    }
    seen.add(item.standId);
  }
  return [...new Set(invalid)];
}

async function upsertStandPriceRows(
  tdb: Db,
  day: { id: number; venue_id: number; currency: Currency },
  prices: readonly StandPriceInput[],
  codeByStandId: ReadonlyMap<number, string>,
): Promise<{ diffBefore: Record<string, number | null>; diffAfter: Record<string, number> }> {
  const existingRows = await tdb
    .select({ standId: raceDayStands.standId, priceMinor: raceDayStands.priceMinor })
    .from(raceDayStands)
    .where(eq(raceDayStands.raceDayId, day.id));
  const prevByStand = new Map(existingRows.map((r) => [r.standId, r.priceMinor]));

  const diffBefore: Record<string, number | null> = {};
  const diffAfter: Record<string, number> = {};
  const sortedPrices = [...prices].sort((a, b) => a.standId - b.standId);
  for (const item of sortedPrices) {
    const prev = prevByStand.get(item.standId) ?? null;
    if (prev !== item.priceMinor) {
      const code = codeByStandId.get(item.standId) ?? String(item.standId);
      diffBefore[code] = prev;
      diffAfter[code] = item.priceMinor;
    }
    await tdb
      .insert(raceDayStands)
      .values({
        raceDayId: day.id,
        standId: item.standId,
        venueId: day.venue_id,
        priceMinor: item.priceMinor,
        currency: day.currency,
      })
      .onConflictDoUpdate({
        target: [raceDayStands.raceDayId, raceDayStands.standId],
        set: { priceMinor: item.priceMinor },
      });
  }
  return { diffBefore, diffAfter };
}

async function lockRaceDayForPricing(tdb: Db, raceDayId: number) {
  const rows = await queryRows<{
    id: number;
    venue_id: number;
    status: RaceDayStatus;
    version: number;
  }>(
    tdb,
    sql`
      SELECT id, venue_id, status, version
      FROM race_days
      WHERE id = ${raceDayId} FOR UPDATE
    `,
  );
  return rows[0];
}

async function lockAndVerifyPricing(
  tdb: Db,
  actor: Viewer | null,
  raceDayId: number,
) {
  // Lock order: race_days (1) -> packages (2) -> lotteries (3) -> race_day_stands (4) -> users (5)
  const day = await lockRaceDayForPricing(tdb, raceDayId);
  const linkedPackages = await lockPackagesForRaceDay(tdb, raceDayId);
  const lottery = await lockLotteryForShare(tdb, raceDayId);
  await tdb.execute(
    sql`SELECT id FROM race_day_stands WHERE race_day_id = ${raceDayId} ORDER BY id ASC FOR UPDATE`,
  );
  const auth = await lockAndVerifyActor(tdb, actor, 'admin');
  if (!auth.ok) throw new PricesRollbackError(auth.error);
  if (!day) throw new PricesRollbackError('NOT_FOUND');
  if (auth.value.isDemo === true) {
    const targetIsDemo = !(await isRaceDayStatusProtectedFromDemo(tdb, Number(day.id)));
    if (checkDemoAdminAction(auth.value, 'updateStandPricesAction', { targetIsDemo }) !== 'ALLOW') {
      throw new PricesRollbackError('DEMO_READ_ONLY');
    }
  }
  if (day.status === 'finished' || day.status === 'cancelled') {
    throw new PricesRollbackError('LOCKED_STATUS');
  }
  if (lottery && (lottery.status === 'scheduled' || lottery.status === 'open' || lottery.status === 'claim_window')) {
    throw new PricesRollbackError('LOTTERY_ACTIVE');
  }
  return { day, linkedPackages, actor: auth.value };
}

async function runUpdatePricesTx(
  tdb: Db,
  actor: Viewer | null,
  input: { raceDayId: number; expectedVersion: number; prices: readonly StandPriceInput[] },
): Promise<UpdateStandPricesResult> {
  const { day, linkedPackages, actor: verified } = await lockAndVerifyPricing(tdb, actor, input.raceDayId);
  if (input.prices.length === 0) {
    throw new PricesRollbackError({ code: 'INVALID_PRICE', standIds: [] });
  }

  const [venue] = await queryRows<{ currency: Currency }>(
    tdb,
    sql`SELECT currency FROM venues WHERE id = ${Number(day.venue_id)} FOR SHARE`,
  );
  if (!venue) throw new PricesRollbackError('NOT_FOUND');

  const venueStands = await tdb
    .select({ id: stands.id, code: stands.code, kind: stands.kind })
    .from(stands)
    .where(eq(stands.venueId, Number(day.venue_id)));
  const invalidStandIds = validatePriceList(
    input.prices,
    new Set(venueStands.map((s) => s.id)),
    venue.currency,
  );
  if (invalidStandIds.length > 0) {
    throw new PricesRollbackError({ code: 'INVALID_PRICE', standIds: invalidStandIds });
  }
  if (Number(day.version) !== input.expectedVersion) {
    throw new PricesRollbackError({ code: 'STALE' });
  }
  const reservedIds = new Set(venueStands.filter((s) => s.kind === 'reserved').map((s) => s.id));
  const pkgCheck = checkPackageDiscountFloor(linkedPackages, input.prices, reservedIds, verified.isDemo === true);
  if (pkgCheck.blocked) {
    throw new PricesRollbackError('ZERO_DISCOUNTED_PRICE');
  }

  const { diffBefore, diffAfter } = await upsertStandPriceRows(
    tdb,
    { id: Number(day.id), venue_id: Number(day.venue_id), currency: venue.currency },
    input.prices,
    new Map(venueStands.map((s) => [s.id, s.code])),
  );
  const changedCount = Object.keys(diffAfter).length;
  const nextVersion = Number(day.version) + 1;
  await tdb.update(raceDays).set({ version: nextVersion }).where(eq(raceDays.id, Number(day.id)));
  if (changedCount > 0) {
    await recordAudit(tdb, {
      actorId: verified.id,
      action: 'race_day.prices',
      entity: 'race_day',
      entityId: String(day.id),
      before: diffBefore,
      after: diffAfter,
    });
  }
  return pkgCheck.warnings.length > 0
    ? { version: nextVersion, changedCount, warnings: pkgCheck.warnings }
    : { version: nextVersion, changedCount };
}

export async function updateStandPrices(
  db: Db,
  actor: Viewer | null,
  input: { raceDayId: number; expectedVersion: number; prices: readonly StandPriceInput[] },
): Promise<Result<UpdateStandPricesResult, UpdatePricesError>> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;
  if (!isPgId(input.raceDayId)) return { ok: false, error: 'NOT_FOUND' };

  try {
    const value = await db.transaction((tx) =>
      runUpdatePricesTx(tx as unknown as Db, actor, input),
    );
    return { ok: true, value };
  } catch (err) {
    if (err instanceof PricesRollbackError) {
      return { ok: false, error: err.payload };
    }
    if (isVenueCurrencyFkError(err)) {
      return { ok: false, error: { code: 'STALE' } };
    }
    throw err;
  }
}
