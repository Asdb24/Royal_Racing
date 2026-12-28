'use client';

import { useEffect } from 'react';
import { isMotionReduced, useMotionReduced } from './motion-pref';
import { observeElement } from './shared-observer';

const REVEAL_SELECTOR = '[data-rr-reveal]:not([data-rr-visible="1"])';

function supportsViewTimeline(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('animation-timeline: view()')
  );
}

/** Reveals blocks one by one, including blocks that arrive later through client navigation. */
function watchReveals(): () => void {
  const watched = new Map<HTMLElement, () => void>();

  function watch(node: HTMLElement): void {
    if (watched.has(node)) return;
    if (node.getBoundingClientRect().top < window.innerHeight * 0.96) {
      node.dataset.rrVisible = '1';
      return;
    }
    const stop = observeElement(node, (entry) => {
      if (!entry.isIntersecting) return;
      node.dataset.rrVisible = '1';
      stop();
      watched.delete(node);
    });
    watched.set(node, stop);
  }

  function sync(): void {
    for (const [node, stop] of watched) {
      if (node.isConnected) continue;
      stop();
      watched.delete(node);
    }
    document.querySelectorAll<HTMLElement>(REVEAL_SELECTOR).forEach(watch);
  }

  sync();
  const mutations = new MutationObserver(sync);
  mutations.observe(document.body, { childList: true, subtree: true });

  return () => {
    mutations.disconnect();
    for (const stop of watched.values()) stop();
    watched.clear();
  };
}

export function MotionRuntime() {
  const reduced = useMotionReduced();

  useEffect(() => {
    const root = document.documentElement;
    if (isMotionReduced()) {
      delete root.dataset.motionIo;
      delete root.dataset.motionReady;
      return;
    }
    root.dataset.motionReady = '1';
    if (supportsViewTimeline()) {
      delete root.dataset.motionIo;
      return () => {
        delete root.dataset.motionReady;
      };
    }

    root.dataset.motionIo = '1';
    const stopWatching = watchReveals();
    return () => {
      stopWatching();
      delete root.dataset.motionIo;
      delete root.dataset.motionReady;
    };
  }, [reduced]);

  return null;
}
