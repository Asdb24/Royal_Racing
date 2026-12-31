'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { pageTimeMs } from '@/ui/page-time';
import { anchorRenderedDeadline, computeRemainingSeconds, secondsLeftAtRender } from './countdown-clock';
import type { HoldBarOrder } from './hold-bar';
import { latestHold, offerRenderedHold, subscribeHold, type HoldSnapshot } from './hold-store';

const noServerHold = () => null;

/** Changes when the hold is replaced or extended, so nothing said about the old one carries over. */
export function holdKey(order: HoldBarOrder): string {
  return `${order.orderId}|${order.expiresAt}`;
}

/** Changes with every newer server answer, so a hold that turns out to be active comes back. */
export function holdReading({ order, serverTime }: HoldSnapshot): string {
  return order ? `${holdKey(order)}|${serverTime}` : '';
}

export function secondsLeftOnHold(order: HoldBarOrder, serverTime: string): number {
  // This also runs while the server draws the page, where no time has passed and nothing may be kept.
  if (typeof document === 'undefined') return secondsLeftAtRender(order.expiresAt, serverTime);
  const nowMs = pageTimeMs();
  return computeRemainingSeconds(anchorRenderedDeadline(order.expiresAt, serverTime, nowMs), nowMs);
}

/** The newest hold known to this browser: from this render, an action here, a check, or another tab. */
export function useNewestHold(
  initialOrder: HoldBarOrder | null,
  initialServerTime: string | null,
): HoldSnapshot {
  const rendered = useMemo<HoldSnapshot>(
    () => ({ order: initialOrder, serverTime: initialServerTime ?? '' }),
    [initialOrder, initialServerTime],
  );
  const newest = useSyncExternalStore(subscribeHold, latestHold, noServerHold);
  useEffect(() => offerRenderedHold(rendered), [rendered]);
  return newest && newest.serverTime >= rendered.serverTime ? newest : rendered;
}

/** Like `useNewestHold`, but the order is gone as soon as its time is up. */
export function useLiveHold(
  initialOrder: HoldBarOrder | null,
  initialServerTime: string | null,
): HoldBarOrder | null {
  const { order, serverTime } = useNewestHold(initialOrder, initialServerTime);
  const [ended, setEnded] = useState<string | null>(null);
  const left = order ? secondsLeftOnHold(order, serverTime) : 0;

  useEffect(() => {
    if (!order || left <= 0) return;
    const end = () => setEnded(holdReading({ order, serverTime }));
    const timer = window.setTimeout(end, left * 1000 + 250);
    // Timers stand still while the computer sleeps.
    const onVisible = () => { if (!document.hidden && secondsLeftOnHold(order, serverTime) <= 0) end(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [order, serverTime, left]);

  if (!order || left <= 0 || ended === holdReading({ order, serverTime })) return null;
  return order;
}
