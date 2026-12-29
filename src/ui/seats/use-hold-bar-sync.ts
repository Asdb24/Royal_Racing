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

/** Asks the server at once and then every few seconds, because checkout or another device can change the hold. */
export function useHoldPoll(opts: {
  active: boolean;
  orderId: number | null;
  onRanOut: () => void;
  onCheckActiveHold?: CheckActiveHold;
}): void {
  const { active, orderId, onRanOut, onCheckActiveHold } = opts;
  const inFlightRef = useRef(false);
  const onRanOutRef = useRef(onRanOut);

  useEffect(() => {
    onRanOutRef.current = onRanOut;
  }, [onRanOut]);

  useEffect(() => {
    if (!onCheckActiveHold || !active) return;
    const poll = async () => {
      if (document.hidden || inFlightRef.current) return;
      inFlightRef.current = true;
      const before = latestHold();
      try {
        const check = await onCheckActiveHold({ orderId });
        if (latestHold() !== before) return;
        if (check.active) offerHold({ order: check.order, serverTime: check.serverTime });
        else if (check.ranOut) onRanOutRef.current();
        else offerHold({ order: null, serverTime: check.serverTime });
      } catch {
        // Keep the current display while offline.
      } finally {
        inFlightRef.current = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), POLL_MS);
    const onVisible = () => { if (!document.hidden) void poll(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [onCheckActiveHold, active, orderId]);
}

export function useBookingCheckoutFlag(active: boolean): void {
  useEffect(() => {
    const root = document.documentElement;
    if (active) root.dataset.bookingCheckout = 'active';
    else delete root.dataset.bookingCheckout;
    return () => { delete root.dataset.bookingCheckout; };
  }, [active]);
}
