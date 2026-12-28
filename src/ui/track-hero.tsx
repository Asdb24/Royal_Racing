'use client';

import { useEffect, useState } from 'react';

const STORAGE_KEY = 'rr_track_drawn';

function ring(r: number): string {
  return `M330 ${273 + r}H870A${r} ${r} 0 0 0 870 ${273 - r}H330A${r} ${r} 0 0 0 330 ${273 + r}Z`;
}

export function TrackHeroArt() {
  const [animate, setAnimate] = useState(false);

  useEffect(() => {
    const reduced =
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.dataset.motion === 'off';
    if (reduced) return;

    try {
      if (window.sessionStorage.getItem(STORAGE_KEY) === '1') return;
      window.sessionStorage.setItem(STORAGE_KEY, '1');
    } catch {
      return;
    }

    const frame = window.requestAnimationFrame(() => setAnimate(true));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const railClass = animate ? 'rr-rail-draw' : undefined;

  return (
    <svg
      viewBox="92 24 1016 488"
      aria-hidden="true"
      className="block h-auto w-full"
    >
      <path d={ring(182)} fill="none" stroke="var(--rr-track-dirt)" strokeWidth="84" />
      <path
        d={ring(140)}
        fill="none"
        stroke="var(--color-ink)"
        strokeWidth="1.6"
        pathLength={1}
        className={railClass}
      />
      <path
        d={ring(224)}
        fill="none"
        stroke="var(--color-ink)"
        strokeWidth="1.6"
        pathLength={1}
        className={railClass}
      />
      <path
        d={ring(145)}
        fill="none"
        stroke="var(--color-ink)"
        strokeWidth="0.8"
        pathLength={1}
        className={railClass}
      />
      <path
        d={ring(229)}
        fill="none"
        stroke="var(--color-ink)"
        strokeWidth="0.8"
        pathLength={1}
        className={railClass}
      />
      <path d="M840 413V497" stroke="var(--color-finish)" strokeWidth="4" />
      <path d="M840 413V386" stroke="var(--color-ink)" strokeWidth="2" />
      <circle cx="840" cy="380" r="8" fill="var(--color-finish)" />
    </svg>
  );
}
