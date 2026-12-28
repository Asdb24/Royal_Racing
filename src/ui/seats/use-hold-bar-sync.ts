'use client';

import { useEffect, useRef, type RefObject } from 'react';
import type { HoldBarOrder } from './hold-bar';

const POLL_MS = 8_000;

interface HoldSnapshot {
  order: HoldBarOrder | null;
  serverTime: string;
}

type HoldUpdateHandler = (order: HoldBarOrder | null, serverTime: string) => void;

// Back and Forward can bring back a layout rendered before the hold changed,
// so the newest known state has to outlive the bar.
let latestHold: HoldSnapshot | null = null;

export function broadcastHoldChange(order: HoldBarOrder | null, serverTime: string): void {
  latestHold = { order, serverTime };
  window.dispatchEvent(new CustomEvent('rr:hold-updated', { detail: { order, serverTime } }));
  if (typeof BroadcastChannel !== 'undefined') {
    const ch = new BroadcastChannel('rr-hold-sync');
    ch.postMessage({ order, serverTime });
    ch.close();
  }
}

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

function useNewerHold(renderedAt: string, onUpdateRef: RefObject<HoldUpdateHandler>): void {
  useEffect(() => {
    if (latestHold && latestHold.serverTime > renderedAt) {
      onUpdateRef.current(latestHold.order, latestHold.serverTime);
    }
  }, [renderedAt, onUpdateRef]);
}

export function useHoldBarSync(opts: {
  active: boolean;
  renderedAt: string;
  onUpdate: HoldUpdateHandler;
  onExpire: (serverTime: string) => void;
  onCheckActiveHold?: () => Promise<
    | { active: true; order: HoldBarOrder; serverTime: string }
    | { active: false; serverTime: string }
  >;
}): void {
  const { active, renderedAt, onUpdate, onExpire, onCheckActiveHold } = opts;
  const onUpdateRef = useRef(onUpdate);
  const onExpireRef = useRef(onExpire);

  useEffect(() => {
    onUpdateRef.current = onUpdate;
    onExpireRef.current = onExpire;
  }, [onUpdate, onExpire]);

  useNewerHold(renderedAt, onUpdateRef);

  useEffect(() => {
    const onWindowUpdate = (ev: Event) => {
      const ce = ev as CustomEvent<HoldSnapshot>;
      if (ce.detail) onUpdateRef.current(ce.detail.order, ce.detail.serverTime);
    };
    window.addEventListener('rr:hold-updated', onWindowUpdate);
    let ch: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      ch = new BroadcastChannel('rr-hold-sync');
      ch.onmessage = (ev) => {
        if (ev.data && typeof ev.data === 'object') {
          const d = ev.data as HoldSnapshot;
          latestHold = d;
          onUpdateRef.current(d.order, d.serverTime);
        }
      };
    }
    return () => {
      window.removeEventListener('rr:hold-updated', onWindowUpdate);
      ch?.close();
    };
  }, []);

  useEffect(() => {
    if (!onCheckActiveHold || !active) return;
    const poll = async () => {
      if (document.hidden) return;
      try {
        const snap = await onCheckActiveHold();
        if (!snap.active) onExpireRef.current(snap.serverTime);
        else onUpdateRef.current(snap.order, snap.serverTime);
      } catch {
        // Keep current display during transient offline state.
      }
    };
    const timer = window.setInterval(() => void poll(), POLL_MS);
    const onVis = () => { if (!document.hidden) void poll(); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [onCheckActiveHold, active]);
}
