import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { readTaxRateBps, RollbackError } from './hold-persist';
import { generateOrderCode } from './order-code';
import type { Currency, HeldPackageOrder, HoldPackageError, Locale, StandCode } from './types';

export interface PackagePersistItem {
  raceDayId: number;
  seatId: number;
  standId: number;
  standCode: StandCode;
  row: string;
  number: number;
  priceMinor: number;
}

export interface PersistPackageHoldInput {
  userId: string;
  packageId: number;
  earliestRaceDayId: number;
  raceDayIds: number[];
  locale: Locale;
  isDemo: boolean;
  now: Date;
  expiresAt: Date;
  currency: Currency;
  items: PackagePersistItem[];
}

async function claimPackageSeatsOrThrow(
  tdb: Db,
  sortedItems: readonly PackagePersistItem[],
  orderId: number,
  userId: string,
  now: Date,
  expiresAt: Date,
): Promise<void> {
  const claimValues = sql.join(
    sortedItems.map((i) => sql`(${i.raceDayId}, ${i.seatId}, ${userId}, ${orderId}, 'held'::seat_claim_state, ${expiresAt.toISOString()}::timestamptz)`),
    sql`, `,
  );
  const claimed = await queryRows<{ race_day_id: number; seat_id: number }>(
    tdb,
    sql`
      INSERT INTO seat_claims (race_day_id, seat_id, user_id, order_id, state, expires_at)
      VALUES ${claimValues}
      ON CONFLICT (race_day_id, seat_id) DO UPDATE SET
        user_id = EXCLUDED.user_id, order_id = EXCLUDED.order_id,
        state = 'held'::seat_claim_state, expires_at = EXCLUDED.expires_at
      WHERE seat_claims.state = 'held' AND seat_claims.expires_at <= ${now.toISOString()}::timestamptz
      RETURNING race_day_id, seat_id
    `,
  );
  if (claimed.length === sortedItems.length) return;
  const claimedSet = new Set(claimed.map((r) => `${Number(r.race_day_id)}:${Number(r.seat_id)}`));
  const byDay = new Map<number, number[]>();
  for (const item of sortedItems) {
    if (claimedSet.has(`${item.raceDayId}:${item.seatId}`)) continue;
    const list = byDay.get(item.raceDayId) ?? [];
    list.push(item.seatId);
    byDay.set(item.raceDayId, list);
  }
  const conflicts = [...byDay.entries()].sort((a, b) => a[0] - b[0]).map(([raceDayId, seatIds]) => ({ raceDayId, seatIds: seatIds.sort((a, b) => a - b) }));
  throw new RollbackError<HoldPackageError>({ code: 'SEATS_TAKEN', conflicts });
}

export async function persistPackageHoldOrder(
  tdb: Db,
  input: PersistPackageHoldInput,
): Promise<HeldPackageOrder> {
  const sortedItems = [...input.items].sort((a, b) => a.raceDayId - b.raceDayId || a.seatId - b.seatId);
  const totalMinor = sortedItems.reduce((sum, item) => sum + item.priceMinor, 0);
  const code = generateOrderCode();
  const taxRateBps = await readTaxRateBps(tdb, input.currency);
  const [insertedOrder] = await queryRows<{ id: number }>(
    tdb,
    sql`
      INSERT INTO orders (code, user_id, race_day_id, package_id, status, currency, total_minor, add_ons_minor, tax_rate_bps, locale, expires_at, extensions, is_demo, created_at)
      VALUES (${code}, ${input.userId}, ${input.earliestRaceDayId}, ${input.packageId}, 'pending'::order_status, ${input.currency}::currency, ${totalMinor}, 0, ${taxRateBps}, ${input.locale}::locale, ${input.expiresAt.toISOString()}::timestamptz, 0, ${input.isDemo}, ${input.now.toISOString()}::timestamptz)
      RETURNING id
    `,
  );
  const orderId = Number(insertedOrder!.id);
  const itemValues = sql.join(
    sortedItems.map((i) => sql`(${orderId}, ${i.raceDayId}, ${i.seatId}, ${i.standId}, ${i.priceMinor}, ${input.currency}::currency)`),
    sql`, `,
  );
  await tdb.execute(sql`INSERT INTO order_items (order_id, race_day_id, seat_id, stand_id, price_minor, currency) VALUES ${itemValues}`);
  await claimPackageSeatsOrThrow(tdb, sortedItems, orderId, input.userId, input.now, input.expiresAt);
  return {
    orderId, code, expiresAt: input.expiresAt, totalMinor, currency: input.currency,
    packageId: input.packageId, raceDayIds: input.raceDayIds,
    items: sortedItems.map((i) => ({ raceDayId: i.raceDayId, seatId: i.seatId, standCode: i.standCode, row: i.row, number: i.number, priceMinor: i.priceMinor })),
  };
}
