'use client';

import { useEffect } from 'react';
import { isMotionReduced } from './motion-pref';
import { observeElement } from './shared-observer';

export function MotionRuntime() {
  useEffect(() => {
    const root = document.documentElement;
    if (isMotionReduced()) {
      delete root.dataset.motionIo;
      delete root.dataset.motionReady;
      return;
    }
    root.dataset.motionReady = '1';

    const hasViewTimeline =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('animation-timeline: view()');

    if (hasViewTimeline) {
      delete root.dataset.motionIo;
      return () => {
        delete root.dataset.motionReady;
      };
    }

    root.dataset.motionIo = '1';
    const cleanups: Array<() => void> = [];
    const nodes = document.querySelectorAll<HTMLElement>('[data-rr-reveal]');

    for (const node of nodes) {
      const rect = node.getBoundingClientRect();
      if (rect.top < window.innerHeight * 0.96) {
        node.dataset.rrVisible = '1';
        continue;
      }
      const stop = observeElement(node, (entry) => {
        if (entry.isIntersecting) {
          node.dataset.rrVisible = '1';
          stop();
        }
      });
      cleanups.push(stop);
    }

    return () => {
      for (const stop of cleanups) stop();
      delete root.dataset.motionIo;
      delete root.dataset.motionReady;
    };
  }, []);

  return null;
}
