'use client';

import { useSyncExternalStore } from 'react';

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';

export function isMotionReduced(): boolean {
  if (typeof window === 'undefined') return false;
  if (document.documentElement.dataset.motion === 'off') return true;
  return window.matchMedia(REDUCED_QUERY).matches;
}

function getServerSnapshot(): boolean {
  return false;
}

const listeners = new Set<() => void>();
let cleanup: (() => void) | null = null;

function notify(): void {
  for (const listener of listeners) listener();
}

function attachSharedListeners(): void {
  if (cleanup || typeof window === 'undefined') return;
  const mq = window.matchMedia(REDUCED_QUERY);
  const observer = new MutationObserver(notify);
  mq.addEventListener('change', notify);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-motion'],
  });
  cleanup = () => {
    mq.removeEventListener('change', notify);
    observer.disconnect();
    cleanup = null;
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  attachSharedListeners();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && cleanup) cleanup();
  };
}

export function useMotionReduced(): boolean {
  return useSyncExternalStore(subscribe, isMotionReduced, getServerSnapshot);
}
