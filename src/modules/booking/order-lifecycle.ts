import { and, asc, eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { orderItems, orders, seatClaims, seats, stands } from '@/db/schema';
import {
  evaluateHeldOrderRaceDay,
  isPositiveInt4,
  lockRaceDayForShare,
  lockSeatsInOrder,
  lockUserForHold,
  readClockTimestamp,
  releaseLockedPendingOrder,
  RollbackError,
} from './hold-tx';
import { getLimits } from './limits';
import type { Currency, ExtendHoldError, HeldOrder, HeldOrderItem, Result } from './types';

async function loadOrderItems(db: Db, orderId: number): Promise<HeldOrderItem[]> {
  return db
    .select({
      seatId: orderItems.seatId,
      standCode: stands.code,
      row: seats.row,
      number: seats.number,
      priceMinor: orderItems.priceMinor,
    })
    .from(orderItems)
    .innerJoin(seats, eq(orderItems.seatId, seats.id))
    .innerJoin(stands, eq(orderItems.standId, stands.id))
    .where(eq(orderItems.orderId, orderId))
    .orderBy(asc(orderItems.seatId));
}

export async function getActiveOrder(db: Db, userId: string): Promise<HeldOrder | null> {
  const rows = await queryRows<{
    id: number;
    code: string;
    expires_at: Date | string;
    total_minor: number;
    currency: Currency;
  }>(
    db,
    sql`
      SELECT id, code, expires_at, total_minor, currency
      FROM orders
      WHERE user_id = ${userId}
        AND status = 'pending'
        AND expires_at > clock_timestamp()
      LIMIT 1
    `,
  );
  const row = rows[0];
  if (!row) return null;

  const orderId = Number(row.id);
  const items = await loadOrderItems(db, orderId);
  return {
    orderId,
    code: row.code,
    expiresAt: new Date(row.expires_at),
    totalMinor: Number(row.total_minor),
    currency: row.currency,
    items,
  };
}

export async function releaseOrder(
  db: Db,
  input: { userId: string; orderId: number },
): Promise<Result<void, 'NOT_FOUND'>> {
  if (!isPositiveInt4(input.orderId)) {
    return { ok: false, error: 'NOT_FOUND' };
  }
  try {
    await db.transaction(async (tx) => {
      const tdb = tx as unknown as Db;
      await lockUserForHold(tdb, input.userId);
      const rows = await queryRows<{ id: number; expires_at: Date | string }>(
        tdb,
        sql`
          SELECT id, expires_at
          FROM orders
          WHERE id = ${input.orderId} AND user_id = ${input.userId} AND status = 'pending'
          FOR UPDATE
        `,
      );
      const row = rows[0];
      if (!row) throw new RollbackError<'NOT_FOUND'>('NOT_FOUND');

      const itemRows = await queryRows<{ seat_id: number }>(
        tdb,
        sql`SELECT seat_id FROM order_items WHERE order_id = ${input.orderId}`,
      );
      await lockSeatsInOrder(tdb, itemRows.map((r) => Number(r.seat_id)));
      const now = await readClockTimestamp(tdb);
      await releaseLockedPendingOrder(
        tdb,
        { id: Number(row.id), expiresAt: new Date(row.expires_at) },
        now,
      );
    });
    return { ok: true, value: undefined };
  } catch (err) {
    if (err instanceof RollbackError) {
      return { ok: false, error: err.payload as 'NOT_FOUND' };
    }
    throw err;
  }
}

async function runExtendHoldTx(
  tdb: Db,
  input: { userId: string; orderId: number },
): Promise<HeldOrder> {
  const ref = (
    await queryRows<{ race_day_id: number }>(
      tdb,
      sql`SELECT race_day_id FROM orders WHERE id = ${input.orderId} AND user_id = ${input.userId}`,
    )
  )[0];
  if (!ref) throw new RollbackError<ExtendHoldError>('NOT_FOUND');

  // Canonical lock order: race_days -> users -> orders -> seats
  const lockedDay = await lockRaceDayForShare(tdb, Number(ref.race_day_id));
  await lockUserForHold(tdb, input.userId);
  const row = (
    await queryRows<{
      id: number; code: string; expires_at: Date | string;
      total_minor: number; currency: Currency; extensions: number;
    }>(
      tdb,
      sql`
        SELECT id, code, expires_at, total_minor, currency, extensions
        FROM orders WHERE id = ${input.orderId} AND user_id = ${input.userId} AND status = 'pending' FOR UPDATE
      `,
    )
  )[0];
  if (!row) throw new RollbackError<ExtendHoldError>('NOT_FOUND');

  const itemRows = await queryRows<{ seat_id: number }>(
    tdb,
    sql`SELECT seat_id FROM order_items WHERE order_id = ${input.orderId}`,
  );
  await lockSeatsInOrder(tdb, itemRows.map((r) => Number(r.seat_id)));
  const now = await readClockTimestamp(tdb);
  const limits = await getLimits(tdb);
  const oldExpiresAt = new Date(row.expires_at);
  if (oldExpiresAt.getTime() <= now.getTime()) throw new RollbackError<ExtendHoldError>('EXPIRED');
  if (evaluateHeldOrderRaceDay(lockedDay, now) !== 'OPEN') throw new RollbackError<ExtendHoldError>('EXPIRED');
  if (Number(row.extensions) >= limits.holdExtensions) {
    throw new RollbackError<ExtendHoldError>('NO_EXTENSIONS_LEFT');
  }
  const newExpiresAt = new Date(
    Math.min(oldExpiresAt.getTime() + limits.holdMinutes * 60_000, lockedDay!.firstRaceAt.getTime()),
  );
  if (newExpiresAt.getTime() <= oldExpiresAt.getTime()) {
    throw new RollbackError<ExtendHoldError>('NO_EXTENSIONS_LEFT');
  }
  await tdb
    .update(orders)
    .set({ expiresAt: newExpiresAt, extensions: Number(row.extensions) + 1 })
    .where(eq(orders.id, input.orderId));
  await tdb
    .update(seatClaims)
    .set({ expiresAt: newExpiresAt })
    .where(and(eq(seatClaims.orderId, input.orderId), eq(seatClaims.state, 'held')));
  const items = await loadOrderItems(tdb, input.orderId);
  return {
    orderId: Number(row.id), code: row.code, expiresAt: newExpiresAt,
    totalMinor: Number(row.total_minor), currency: row.currency, items,
  };
}

export async function extendHold(
  db: Db,
  input: { userId: string; orderId: number },
): Promise<Result<HeldOrder, ExtendHoldError>> {
  if (!isPositiveInt4(input.orderId)) {
    return { ok: false, error: 'NOT_FOUND' };
  }
  try {
    const order = await db.transaction((tx) => runExtendHoldTx(tx as unknown as Db, input));
    return { ok: true, value: order };
  } catch (err) {
    if (err instanceof RollbackError) {
      return { ok: false, error: err.payload as ExtendHoldError };
    }
    throw err;
  }
}

export async function releaseUserHolds(db: Db, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    await tdb.execute(sql`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`);
    const rows = await queryRows<{ id: number; expires_at: Date | string }>(
      tdb,
      sql`
        SELECT id, expires_at
        FROM orders
        WHERE user_id = ${userId} AND status = 'pending'
        ORDER BY id
        FOR UPDATE
      `,
    );
    const pendingRows = rows.map((r) => ({ id: Number(r.id), expiresAt: new Date(r.expires_at) }));
    if (pendingRows.length === 0) return;

    const idList = sql.join(pendingRows.map((p) => sql`${p.id}::int`), sql`, `);
    const itemRows = await queryRows<{ seat_id: number }>(
      tdb,
      sql`SELECT seat_id FROM order_items WHERE order_id IN (${idList})`,
    );
    await lockSeatsInOrder(tdb, itemRows.map((r) => Number(r.seat_id)));
    const now = await readClockTimestamp(tdb);

    for (const pending of pendingRows) {
      await releaseLockedPendingOrder(tdb, pending, now);
    }
  });
}
