'use client';

import { useEffect, useRef } from 'react';
import { useMotionReduced } from '@/ui/motion/motion-pref';

function supportsViewTimeline(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('animation-timeline: view()')
  );
}

/**
 * Pure decorative vertical rail inside the race program timeline.
 * CSS view-timeline handles modern browsers; this component only runs a
 * passive rAF updater when the browser lacks animation-timeline: view().
 */
export function RaceDayTimelineRail() {
  const progressRef = useRef<HTMLSpanElement>(null);
  const reduced = useMotionReduced();

  useEffect(() => {
    const bar = progressRef.current;
    const container = bar?.closest('.rr-schedule-timeline') as HTMLElement | null;
    if (!bar || !container || reduced || supportsViewTimeline()) {
      bar?.style.removeProperty('--rr-timeline-progress');
      return;
    }

    let rafId = 0;
    const sync = () => {
      rafId = 0;
      const rect = container.getBoundingClientRect();
      const vh = window.innerHeight;
      const start = vh * 0.85;
      const total = Math.max(1, rect.height + vh * 0.55);
      const raw = (start - rect.top) / total;
      const clamped = Math.max(0, Math.min(1, raw));
      bar.style.setProperty('--rr-timeline-progress', clamped.toFixed(3));
    };

    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(sync);
    };

    sync();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [reduced]);

  return (
    <span aria-hidden="true" className="rr-timeline-track">
      <span ref={progressRef} className="rr-timeline-progress" />
    </span>
  );
}
