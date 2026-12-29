'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { anchorRenderedDeadline, computeRemainingSeconds } from './countdown-clock';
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
  const anchor = anchorRenderedDeadline(order.expiresAt, serverTime, performance.now(), Date.now());
  return computeRemainingSeconds(anchor, performance.now(), Date.now());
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

  useEffect(() => {
    if (!order) return;
    const waitMs = secondsLeftOnHold(order, serverTime) * 1000 + 250;
    const timer = window.setTimeout(() => setEnded(holdReading({ order, serverTime })), waitMs);
    return () => window.clearTimeout(timer);
  }, [order, serverTime]);

  return ended === holdReading({ order, serverTime }) ? null : order;
}
