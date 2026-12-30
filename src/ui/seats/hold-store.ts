import { pageTimeMs } from '@/ui/page-time';
import { noteRenderArrival } from './countdown-clock';
import type { HoldBarOrder } from './hold-bar';

export interface HoldSnapshot {
  order: HoldBarOrder | null;
  /** The database clock when this was read. Empty when the server could not tell. */
  serverTime: string;
}

const CHANNEL_NAME = 'rr-hold-sync';

let latest: HoldSnapshot | null = null;
let channel: BroadcastChannel | null = null;
const listeners = new Set<() => void>();

export function latestHold(): HoldSnapshot | null {
  return latest;
}

/**
 * Names what happened to an order after its page was drawn, or null when nothing did.
 * Every further change gets another name, so the page knows that it has to look again.
 */
export function changedSinceRender(
  newest: HoldSnapshot | null,
  rendered: { orderCode: string; expiresAt: string; renderedAt: string },
): string | null {
  if (!newest || newest.serverTime <= rendered.renderedAt) return null;
  if (!newest.order) return 'released';
  const { code, expiresAt } = newest.order;
  return code === rendered.orderCode && expiresAt === rendered.expiresAt ? null : `${code}|${expiresAt}`;
}

/** Answers can arrive out of order, so the server's own time decides which one is newer. */
export function offerHold(next: HoldSnapshot): boolean {
  if (!next.serverTime || (latest && next.serverTime < latest.serverTime)) return false;
  if (next.order) noteRenderArrival(next.serverTime, pageTimeMs());
  latest = next;
  for (const listener of listeners) listener();
  return true;
}

/** Back and Forward bring old renders back, so a rendered hold must be strictly newer to count. */
export function offerRenderedHold(rendered: HoldSnapshot): void {
  if (latest && rendered.serverTime <= latest.serverTime) return;
  offerHold(rendered);
}

/** Keeps a change made in this tab and tells the other tabs. */
export function publishHold(next: HoldSnapshot): void {
  if (!offerHold(next) || typeof BroadcastChannel === 'undefined') return;
  const target = channel ?? new BroadcastChannel(CHANNEL_NAME);
  target.postMessage(next);
  if (target !== channel) target.close();
}

function isHoldSnapshot(value: unknown): value is HoldSnapshot {
  return typeof value === 'object' && value !== null && 'order' in value && 'serverTime' in value;
}

export function subscribeHold(listener: () => void): () => void {
  listeners.add(listener);
  if (!channel && typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent<unknown>) => {
      if (isHoldSnapshot(event.data)) offerHold(event.data);
    };
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    channel?.close();
    channel = null;
  };
}
