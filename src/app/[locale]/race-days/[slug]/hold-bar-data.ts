import { headers } from 'next/headers';
import { eq, sql } from 'drizzle-orm';
import { orders, raceDays } from '@/db/schema';
import { isHoldBarHiddenPath } from '@/ui/seats/hold-bar-path';
import type { SerializedHeldOrder } from './actions';

function noHold() {
  return { order: null, serverTime: new Date().toISOString() };
}

interface ActiveHold {
  order: SerializedHeldOrder | null;
  serverTime: string;
}

export async function loadActiveHoldForViewer(): Promise<ActiveHold> {
  const hdrs = await headers();
  if (isHoldBarHiddenPath(hdrs.get('x-rr-pathname'))) {
    return noHold();
  }
  const cookieHeader = hdrs.get('cookie') ?? '';
  if (!/(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/.test(cookieHeader)) {
    return noHold();
  }

  try {
    return await readActiveHold(hdrs);
  } catch (error) {
    // The bar sits in the layout of every page: without it the page still works.
    console.error('Hold bar could not load:', error instanceof Error ? error.message : error);
    return noHold();
  }
}

async function readActiveHold(hdrs: Headers): Promise<ActiveHold> {
  const [{ db, queryRows }, { getViewer }, { getActiveOrder, getLimits }] = await Promise.all([
    import('@/db/client'),
    import('@/modules/identity'),
    import('@/modules/booking'),
  ]);
  const database = db();
  const viewer = await getViewer(database, hdrs);
  if (!viewer) return noHold();

  const active = await getActiveOrder(database, viewer.id);
  if (!active) return noHold();

  const [[meta], limits, clockRows] = await Promise.all([
    database
      .select({
        extensions: orders.extensions,
        raceDaySlug: raceDays.slug,
      })
      .from(orders)
      .innerJoin(raceDays, eq(orders.raceDayId, raceDays.id))
      .where(eq(orders.id, active.orderId)),
    getLimits(database),
    queryRows<{ now: Date | string }>(database, sql`SELECT clock_timestamp() AS now`),
  ]);

  const extensionsUsed = meta?.extensions ?? 0;
  return {
    serverTime: new Date(clockRows[0]!.now).toISOString(),
    order: {
      orderId: active.orderId,
      code: active.code,
      expiresAt: active.expiresAt.toISOString(),
      totalMinor: active.totalMinor,
      currency: active.currency,
      raceDaySlug: meta?.raceDaySlug ?? '',
      extensionsLeft: Math.max(0, limits.holdExtensions - extensionsUsed),
      holdDurationSeconds: Math.max(60, limits.holdMinutes * 60),
      items: active.items,
    },
  };
}
