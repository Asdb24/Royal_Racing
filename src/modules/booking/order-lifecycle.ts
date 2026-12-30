import { isPgId } from '@/db/int4';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import {
  buildResaleReleaseInstruction,
  lockOpenPaymentsForOrder,
  lockPendingResaleForRelease,
  lockRaceDaysForShare,
  lockSeatsInOrder,
  lockUserForHold,
  MAX_PENDING_CONTEXT_RETRIES,
  readClockTimestamp,
  releaseLockedPendingOrder,
  RollbackError,
} from './hold-tx';
import { getLimits } from './limits';
import { extendHold, loadOrderItems, preReadOrderDayIds } from './order-extend';
import type { Currency, HeldOrder, Result } from './types';

export { extendHold, loadOrderItems };

export async function getActiveOrder(db: Db, userId: string): Promise<HeldOrder | null> {
  const rows = await queryRows<{
    id: number; code: string; expires_at: Date | string;
    total_minor: number; currency: Currency; package_id: number | null; resale_listing_id: number | null;
  }>(
    db,
    sql`
      SELECT id, code, expires_at, total_minor, currency, package_id, resale_listing_id
      FROM orders
      WHERE user_id = ${userId} AND status = 'pending' AND expires_at > clock_timestamp()
      LIMIT 1
    `,
  );
  const row = rows[0];
  if (!row) return null;
  const orderId = Number(row.id);
  const items = await loadOrderItems(db, orderId);
  return {
    orderId, code: row.code, expiresAt: new Date(row.expires_at),
    totalMinor: Number(row.total_minor), currency: row.currency,
    packageId: row.package_id === null ? null : Number(row.package_id),
    resaleListingId: row.resale_listing_id === null ? null : Number(row.resale_listing_id),
    items,
  };
}

async function runReleaseOrderTx(tdb: Db, input: { userId: string; orderId: number }): Promise<void> {
  const ref = (await queryRows<{ race_day_id: number; resale_listing_id: number | null }>(
    tdb, sql`SELECT race_day_id, resale_listing_id FROM orders WHERE id = ${input.orderId} AND user_id = ${input.userId}`,
  ))[0];
  if (!ref) throw new RollbackError<'NOT_FOUND'>('NOT_FOUND');
  const refListingId = ref.resale_listing_id === null ? null : Number(ref.resale_listing_id);
  const ticketIds = refListingId !== null
    ? (await queryRows<{ ticket_id: number }>(tdb, sql`SELECT ticket_id FROM resale_listings WHERE id = ${refListingId}`)).map((r) => Number(r.ticket_id))
    : [];
  // Canonical lock order: 1 race_days -> 5 users -> 6 orders -> 7 payments -> 9 seats -> 10 seat_claims -> 11 tickets -> 13 resale_listings
  const dayIds = await preReadOrderDayIds(tdb, input.orderId, Number(ref.race_day_id));
  const lockedDays = await lockRaceDaysForShare(tdb, dayIds);
  await lockUserForHold(tdb, input.userId);
  const row = (await queryRows<{ id: number; race_day_id: number; expires_at: Date | string; is_demo: boolean; resale_listing_id: number | null }>(
    tdb, sql`SELECT id, race_day_id, expires_at, is_demo, resale_listing_id FROM orders WHERE id = ${input.orderId} AND user_id = ${input.userId} AND status = 'pending' FOR UPDATE`,
  ))[0];
  if (!row || Number(row.race_day_id) !== Number(ref.race_day_id)) throw new RollbackError<'NOT_FOUND'>('NOT_FOUND');
  if ((row.resale_listing_id === null ? null : Number(row.resale_listing_id)) !== refListingId) {
    throw new RollbackError<'RETRY'>('RETRY');
  }
  const openPayments = await lockOpenPaymentsForOrder(tdb, Number(row.id));
  const itemRows = await queryRows<{ seat_id: number }>(tdb, sql`SELECT DISTINCT seat_id FROM order_items WHERE order_id = ${input.orderId} ORDER BY seat_id`);
  await lockSeatsInOrder(tdb, itemRows.map((r) => Number(r.seat_id)));
  await tdb.execute(sql`SELECT race_day_id, seat_id FROM seat_claims WHERE order_id = ${input.orderId} AND state = 'held' ORDER BY race_day_id, seat_id FOR UPDATE`);
  const lockedResale = await lockPendingResaleForRelease(tdb, {
    id: Number(row.id),
    context: { orderId: Number(row.id), raceDayIds: dayIds, seatIds: [], ticketIds, resaleListingId: refListingId },
  });
  const now = await readClockTimestamp(tdb);
  const limits = await getLimits(tdb);
  const resaleRelease = buildResaleReleaseInstruction(lockedResale, lockedDays, now, limits);
  await releaseLockedPendingOrder(
    tdb,
    { id: Number(row.id), expiresAt: new Date(row.expires_at), isDemo: row.is_demo === true },
    now, openPayments, { reason: 'release', resaleRelease },
  );
}

export async function releaseOrder(
  db: Db,
  input: { userId: string; orderId: number },
): Promise<Result<void, 'NOT_FOUND'>> {
  if (!isPgId(input.orderId)) return { ok: false, error: 'NOT_FOUND' };
  for (let attempt = 1; attempt <= MAX_PENDING_CONTEXT_RETRIES; attempt++) {
    try {
      await db.transaction((tx) => runReleaseOrderTx(tx as unknown as Db, input));
      return { ok: true, value: undefined };
    } catch (err) {
      if (err instanceof RollbackError) {
        if (err.payload === 'RETRY' && attempt < MAX_PENDING_CONTEXT_RETRIES) continue;
        return { ok: false, error: 'NOT_FOUND' };
      }
      throw err;
    }
  }
  return { ok: false, error: 'NOT_FOUND' };
}
