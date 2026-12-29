import { headers } from 'next/headers';
import { eq, sql } from 'drizzle-orm';
import { orders, raceDays } from '@/db/schema';
import { isHoldBarHiddenPath } from '@/ui/seats/hold-bar-path';
import type { SerializedHeldOrder } from './actions';

/** An empty time means nobody looked, so the bar asks for itself once it may be shown. */
const NOT_CHECKED = { order: null, serverTime: '' } as const;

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
    return NOT_CHECKED;
  }
  const cookieHeader = hdrs.get('cookie') ?? '';
  if (!/(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/.test(cookieHeader)) {
    return noHold();
  }

  try {
    const { order, serverTime } = await readActiveHold(hdrs);
    return { order, serverTime };
  } catch (error) {
    // The bar sits in the layout of every page: without it the page still works.
    console.error('Hold bar could not load:', error instanceof Error ? error.message : error);
    return NOT_CHECKED;
  }
}

export async function readActiveHold(hdrs: Headers): Promise<ActiveHold & { viewerId: string | null }> {
  const [{ db, queryRows }, { getViewer }, { getActiveOrder, getLimits }] = await Promise.all([
    import('@/db/client'),
    import('@/modules/identity'),
    import('@/modules/booking'),
  ]);
  const database = db();
  const viewer = await getViewer(database, hdrs);
  if (!viewer) return { ...noHold(), viewerId: null };

  // Read first: a hold changed while this runs must look newer than this answer.
  const [clock] = await queryRows<{ now: Date | string }>(database, sql`SELECT clock_timestamp() AS now`);
  const serverTime = new Date(clock!.now).toISOString();
  const active = await getActiveOrder(database, viewer.id);
  if (!active) return { order: null, serverTime, viewerId: viewer.id };

  const [[meta], limits] = await Promise.all([
    database
      .select({
        extensions: orders.extensions,
        raceDaySlug: raceDays.slug,
      })
      .from(orders)
      .innerJoin(raceDays, eq(orders.raceDayId, raceDays.id))
      .where(eq(orders.id, active.orderId)),
    getLimits(database),
  ]);

  const extensionsUsed = meta?.extensions ?? 0;
  return {
    serverTime,
    viewerId: viewer.id,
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
