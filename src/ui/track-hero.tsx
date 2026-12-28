'use client';

import { useEffect } from 'react';
import { TRACK_DRAWN_KEY } from '@/ui/storage-keys';

function ring(r: number): string {
  return `M330 ${273 + r}H870A${r} ${r} 0 0 0 870 ${273 - r}H330A${r} ${r} 0 0 0 330 ${273 + r}Z`;
}

function finishTrackDraw(): void {
  delete document.documentElement.dataset.trackDraw;
  try {
    window.sessionStorage.setItem(TRACK_DRAWN_KEY, '1');
  } catch {
    // sessionStorage may be unavailable
  }
}

export function TrackHeroArt() {
  useEffect(() => {
    return () => finishTrackDraw();
  }, []);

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
        onAnimationEnd={finishTrackDraw}
        className="rr-track-rail"
      />
      <path
        d={ring(224)}
        fill="none"
        stroke="var(--color-ink)"
        strokeWidth="1.6"
        pathLength={1}
        className="rr-track-rail"
      />
      <path
        d={ring(145)}
        fill="none"
        stroke="var(--color-ink)"
        strokeWidth="0.8"
        pathLength={1}
        className="rr-track-rail"
      />
      <path
        d={ring(229)}
        fill="none"
        stroke="var(--color-ink)"
        strokeWidth="0.8"
        pathLength={1}
        className="rr-track-rail"
      />
      <path d="M840 413V497" stroke="var(--color-finish)" strokeWidth="4" />
      <path d="M840 413V386" stroke="var(--color-ink)" strokeWidth="2" />
      <circle cx="840" cy="380" r="8" fill="var(--color-finish)" />
    </svg>
  );
}
