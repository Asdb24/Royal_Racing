import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { orderItems, orders, settings, users } from '@/db/schema';
import { generateOrderCode } from './order-code';
import type { Currency, HeldOrder, HeldOrderItem, HoldError, Locale } from './types';

export async function readTaxRateBps(tx: Db, currency: Currency): Promise<number> {
  const key = currency === 'JPY' ? 'tax_rate_jp_bps' : 'tax_rate_us_bps';
  const fallback = currency === 'JPY' ? 1000 : 600;
  const [row] = await tx
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, key));
  if (typeof row?.value === 'number' && Number.isInteger(row.value) && row.value >= 0 && row.value <= 100_000) {
    return row.value;
  }
  return fallback;
}

export class RollbackError<E> extends Error {
  readonly payload: E;

  constructor(payload: E) {
    super('TRANSACTION_ROLLBACK');
    this.payload = payload;
  }
}

export interface PersistHoldInput {
  userId: string;
  raceDayId: number;
  locale: Locale;
  now: Date;
  expiresAt: Date;
  currency: Currency;
  lotteryEntryId?: number;
  items: Array<HeldOrderItem & { standId: number }>;
}

async function claimOrderSeats(tx: Db, orderId: number, input: PersistHoldInput): Promise<void> {
  const valuesSql = sql.join(
    input.items.map(
      (item) =>
        sql`(${input.raceDayId}::int, ${item.seatId}::int, ${input.userId}::text, ${orderId}::int, 'held'::seat_claim_state, ${input.expiresAt.toISOString()}::timestamptz)`,
    ),
    sql`, `,
  );
  const claimed = await queryRows<{ seat_id: number }>(
    tx,
    sql`
      INSERT INTO seat_claims (race_day_id, seat_id, user_id, order_id, state, expires_at)
      VALUES ${valuesSql}
      ON CONFLICT (race_day_id, seat_id) DO UPDATE SET
        user_id = EXCLUDED.user_id,
        order_id = EXCLUDED.order_id,
        state = 'held',
        expires_at = EXCLUDED.expires_at
      WHERE seat_claims.state = 'held'
        AND seat_claims.expires_at <= ${input.now.toISOString()}::timestamptz
      RETURNING seat_id
    `,
  );
  const got = new Set(claimed.map((r) => Number(r.seat_id)));
  if (got.size < input.items.length) {
    const missing = input.items
      .map((item) => item.seatId)
      .filter((id) => !got.has(id))
      .sort((a, b) => a - b);
    throw new RollbackError<HoldError>({ code: 'SEATS_TAKEN', seatIds: missing });
  }
}

export async function persistHoldOrder(tx: Db, input: PersistHoldInput): Promise<HeldOrder> {
  const totalMinor = input.items.reduce((sum, item) => sum + item.priceMinor, 0);
  const taxRateBps = await readTaxRateBps(tx, input.currency);
  const [userRow] = await tx
    .select({ isDemo: users.isDemo })
    .from(users)
    .where(eq(users.id, input.userId));
  const code = generateOrderCode();
  const [order] = await tx
    .insert(orders)
    .values({
      code,
      userId: input.userId,
      raceDayId: input.raceDayId,
      status: 'pending',
      currency: input.currency,
      totalMinor,
      addOnsMinor: 0,
      taxRateBps,
      locale: input.locale,
      expiresAt: input.expiresAt,
      extensions: 0,
      lotteryEntryId: input.lotteryEntryId ?? null,
      isDemo: userRow?.isDemo === true,
      createdAt: input.now,
    })
    .returning({ id: orders.id });

  const orderId = order!.id;
  await tx.insert(orderItems).values(
    input.items.map((item) => ({
      orderId,
      raceDayId: input.raceDayId,
      seatId: item.seatId,
      standId: item.standId,
      priceMinor: item.priceMinor,
      currency: input.currency,
    })),
  );
  await claimOrderSeats(tx, orderId, input);

  return {
    orderId,
    code,
    expiresAt: input.expiresAt,
    totalMinor,
    currency: input.currency,
    items: input.items.map(({ seatId, standCode, row, number, priceMinor }) => ({
      seatId,
      standCode,
      row,
      number,
      priceMinor,
    })),
  };
}
