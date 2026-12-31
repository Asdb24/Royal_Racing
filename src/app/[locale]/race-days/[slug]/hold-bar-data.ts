import { headers } from 'next/headers';
import { logEvent } from '@/lib/logger';
import { isHoldBarHiddenPath } from '@/ui/seats/hold-bar-path';
import type { SerializedHeldOrder } from './actions';
import { estimateServerTimeIso, readServerTimeIso, serializeHeldOrder } from './serialize-hold';

/** An empty time means nobody looked, so the bar asks for itself once it may be shown. */
const NOT_CHECKED = { order: null, serverTime: '' } as const;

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
    // Dated now, so the hold of someone who just signed out leaves the page with them.
    return { order: null, serverTime: estimateServerTimeIso() };
  }
  try {
    const { order, serverTime } = await readActiveHold(hdrs);
    return { order, serverTime };
  } catch (error) {
    // The bar sits in the layout of every page: without it the page still works.
    logEvent('error', 'hold_bar.load_failed', { error });
    return NOT_CHECKED;
  }
}

export async function readActiveHold(hdrs: Headers): Promise<ActiveHold & { viewerId: string | null }> {
  const [{ db }, { getViewer }, { getActiveOrder }] = await Promise.all([
    import('@/db/client'),
    import('@/modules/identity'),
    import('@/modules/booking'),
  ]);
  const database = db();
  // Read first: a hold changed while this runs must look newer than this answer.
  const serverTime = await readServerTimeIso(database);
  const viewer = await getViewer(database, hdrs);
  if (!viewer) return { order: null, serverTime, viewerId: null };

  const active = await getActiveOrder(database, viewer.id);
  if (!active) return { order: null, serverTime, viewerId: viewer.id };

  const serialized = await serializeHeldOrder(database, active, serverTime);
  return {
    serverTime: serialized.serverTime,
    viewerId: viewer.id,
    order: serialized.order,
  };
}
