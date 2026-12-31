import { eq, sql } from 'drizzle-orm';
import { queryRows, type db } from '@/db/client';
import { orders, raceDays } from '@/db/schema';
import { getLimits, getPhase7Limits, isWaitlistOrder, type HeldOrder } from '@/modules/booking';
import type { SerializedHeldOrder } from './actions';

/** How far the database clock is ahead of the clock of this computer, as last seen. */
let databaseAheadMs = 0;
const TRUSTED_ANSWER_MS = 1_000;

export async function readServerTimeIso(database: ReturnType<typeof db>): Promise<string> {
  const askedAt = performance.now();
  const rows = await queryRows<{ now: Date | string }>(database, sql`SELECT clock_timestamp() AS now`);
  const now = new Date(rows[0]!.now);
  // A slow answer says little about the difference between the two clocks.
  if (performance.now() - askedAt < TRUSTED_ANSWER_MS) databaseAheadMs = now.getTime() - Date.now();
  return now.toISOString();
}

/** The database time without asking for it: answers dated by two different clocks could not be compared. */
export function estimateServerTimeIso(): string {
  return new Date(Date.now() + databaseAheadMs).toISOString();
}

export async function serializeHeldOrder(
  database: ReturnType<typeof db>,
  order: HeldOrder,
  knownServerTime?: string,
): Promise<{ order: SerializedHeldOrder; serverTime: string }> {
  const [[meta], limits, phase7, waitlistOrder, serverTime] = await Promise.all([
    database
      .select({
        extensions: orders.extensions,
        resaleListingId: orders.resaleListingId,
        raceDaySlug: raceDays.slug,
      })
      .from(orders)
      .innerJoin(raceDays, eq(orders.raceDayId, raceDays.id))
      .where(eq(orders.id, order.orderId)),
    getLimits(database),
    getPhase7Limits(database),
    isWaitlistOrder(database, order.orderId),
    knownServerTime ? Promise.resolve(knownServerTime) : readServerTimeIso(database),
  ]);
  const extensionsUsed = meta?.extensions ?? 0;
  const isResaleOrder = (meta?.resaleListingId ?? order.resaleListingId ?? null) !== null;
  return {
    serverTime,
    order: {
      orderId: order.orderId,
      code: order.code,
      expiresAt: order.expiresAt.toISOString(),
      totalMinor: order.totalMinor,
      currency: order.currency,
      raceDaySlug: meta?.raceDaySlug ?? '',
      extensionsLeft: waitlistOrder || isResaleOrder ? 0 : Math.max(0, limits.holdExtensions - extensionsUsed),
      holdDurationSeconds: waitlistOrder
        ? Math.max(60, phase7.waitlistOfferMinutes * 60)
        : Math.max(60, limits.holdMinutes * 60),
      items: order.items,
    },
  };
}
