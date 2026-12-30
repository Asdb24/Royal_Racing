'use client';

import { useEffect, useRef, type RefObject } from 'react';
import type { HoldBarOrder } from './hold-bar';
import { latestHold, offerHold } from './hold-store';

const POLL_MS = 8_000;

export type HoldCheck =
  | { active: true; order: HoldBarOrder; serverTime: string }
  /** `ranOut` is false when the order was paid for or released somewhere else. */
  | { active: false; ranOut: boolean; serverTime: string };

export type CheckActiveHold = (input: { orderId: number | null }) => Promise<HoldCheck>;

export function useHoldBarOffset(visible: boolean, barRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = document.documentElement;
    const body = document.body;
    const clear = () => {
      delete root.dataset.holdBar;
      root.style.removeProperty('--rr-hold-bar-offset');
      root.style.removeProperty('scroll-padding-bottom');
      body.style.removeProperty('padding-bottom');
    };
    if (!visible) {
      clear();
      return;
    }
    const el = barRef.current;
    if (!el) return;
    const syncOffset = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      root.dataset.holdBar = 'active';
      root.style.setProperty('--rr-hold-bar-offset', `${h}px`);
      root.style.scrollPaddingBottom = `${h + 16}px`;
      body.style.paddingBottom = `${h}px`;
    };
    syncOffset();
    const ro = new ResizeObserver(syncOffset);
    ro.observe(el);
    return () => {
      ro.disconnect();
      clear();
    };
  }, [visible, barRef]);
}

function applyHoldCheck(
  check: HoldCheck,
  onActive: ((check: { order: HoldBarOrder; serverTime: string }) => void) | undefined,
  onRanOut: () => void,
): void {
  if (check.active) {
    offerHold({ order: check.order, serverTime: check.serverTime });
    onActive?.({ order: check.order, serverTime: check.serverTime });
  } else if (check.ranOut) {
    onRanOut();
  } else {
    offerHold({ order: null, serverTime: check.serverTime });
  }
}

/** Asks the server at once and then regularly, because checkout or another device can change the hold. */
export function useHoldPoll(opts: {
  active: boolean;
  orderId: number | null;
  everyMs?: number;
  checkNowToken?: number;
  onActive?: (check: { order: HoldBarOrder; serverTime: string }) => void;
  onRanOut: () => void;
  onCheckActiveHold?: CheckActiveHold;
}): void {
  const { active, orderId, everyMs = POLL_MS, checkNowToken, onActive, onRanOut, onCheckActiveHold } = opts;
  const inFlightRef = useRef(false);
  const queuedCheckRef = useRef(false);
  const pollRef = useRef<(() => Promise<void>) | null>(null);
  const onActiveRef = useRef(onActive);
  const onRanOutRef = useRef(onRanOut);

  useEffect(() => {
    onActiveRef.current = onActive;
    onRanOutRef.current = onRanOut;
  }, [onActive, onRanOut]);

  useEffect(() => {
    if (!onCheckActiveHold || !active) return;
    let disposed = false;
    const poll = async () => {
      if (disposed || document.hidden || inFlightRef.current) return;
      inFlightRef.current = true;
      const before = latestHold();
      try {
        const check = await onCheckActiveHold({ orderId });
        if (disposed || latestHold() !== before) return;
        applyHoldCheck(check, onActiveRef.current, onRanOutRef.current);
      } catch {
        // Keep the current display while offline.
      } finally {
        inFlightRef.current = false;
        // The hold may have changed while this ran, so the newest poll takes over, not this one.
        if (queuedCheckRef.current) {
          queuedCheckRef.current = false;
          void pollRef.current?.();
        }
      }
    };
    pollRef.current = poll;
    if (inFlightRef.current) queuedCheckRef.current = true;
    else void poll();
    const timer = window.setInterval(() => void poll(), everyMs);
    const onVisible = () => { if (!document.hidden) void poll(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      disposed = true;
      pollRef.current = null;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [onCheckActiveHold, active, orderId, everyMs]);

  useEffect(() => {
    if (!checkNowToken || !active || !onCheckActiveHold) return;
    if (inFlightRef.current) { queuedCheckRef.current = true; return; }
    void pollRef.current?.();
  }, [checkNowToken, active, onCheckActiveHold]);
}

export function useBookingCheckoutFlag(active: boolean): void {
  useEffect(() => {
    const root = document.documentElement;
    if (active) root.dataset.bookingCheckout = 'active';
    else delete root.dataset.bookingCheckout;
    return () => { delete root.dataset.bookingCheckout; };
  }, [active]);
}
