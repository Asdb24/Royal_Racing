'use client';

import { memo, useEffect } from 'react';
import { TRACK_DRAWN_KEY } from '@/ui/storage-keys';
import type { StandCode } from '@/ui/home/home-types';

export interface StandFootprintSpec {
  code: StandCode;
  x: number;
  width: number;
  centerX: number;
}

export const STAND_FOOTPRINTS: Record<StandCode, StandFootprintSpec> = {
  bend: { code: 'bend', x: 240, width: 140, centerX: 310 },
  main: { code: 'main', x: 415, width: 250, centerX: 540 },
  finish: { code: 'finish', x: 700, width: 170, centerX: 785 },
  standing: { code: 'standing', x: 905, width: 115, centerX: 962.5 },
};

const LEFT_ORDER: readonly StandCode[] = ['bend', 'main', 'finish', 'standing'];
const RIGHT_ORDER: readonly StandCode[] = ['standing', 'finish', 'main', 'bend'];

export function orderedStandsForDirection<T extends { code: StandCode }>(
  stands: readonly T[],
  direction: 'left' | 'right',
): T[] {
  const rank = direction === 'right' ? RIGHT_ORDER : LEFT_ORDER;
  return [...stands].sort((a, b) => rank.indexOf(a.code) - rank.indexOf(b.code));
}

function ovalRing(r: number): string {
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

export const CourseTrackSvg = memo(function CourseTrackSvg({
  surface,
  direction,
}: {
  surface: 'dirt' | 'turf';
  direction: 'left' | 'right';
}) {
  useEffect(() => {
    return () => finishTrackDraw();
  }, []);

  const fillVar = surface === 'turf' ? 'var(--rr-track-turf)' : 'var(--rr-track-dirt)';
  const mirrorTransform = direction === 'right' ? 'translate(1200 0) scale(-1 1)' : undefined;

  return (
    <svg
      viewBox="92 24 1016 488"
      aria-hidden="true"
      className="block h-auto w-full"
    >
      <g transform={mirrorTransform}>
        <path d={ovalRing(182)} fill="none" stroke={fillVar} strokeWidth="84" />
        <path
          d={ovalRing(140)}
          fill="none"
          stroke="var(--color-ink)"
          strokeWidth="1.6"
          pathLength={1}
          onAnimationEnd={finishTrackDraw}
          className="rr-track-rail"
        />
        <path
          d={ovalRing(224)}
          fill="none"
          stroke="var(--color-ink)"
          strokeWidth="1.6"
          pathLength={1}
          className="rr-track-rail"
        />
        <path
          d={ovalRing(145)}
          fill="none"
          stroke="var(--color-ink)"
          strokeWidth="0.8"
          pathLength={1}
          className="rr-track-rail"
        />
        <path
          d={ovalRing(229)}
          fill="none"
          stroke="var(--color-ink)"
          strokeWidth="0.8"
          pathLength={1}
          className="rr-track-rail"
        />
        <path d="M840 413V497" stroke="var(--color-finish)" strokeWidth="4" />
        <path d="M840 413V386" stroke="var(--color-ink)" strokeWidth="2" />
        <circle cx="840" cy="380" r="8" fill="var(--color-finish)" />
        <g className="hidden min-[900px]:inline">
          {LEFT_ORDER.map((code) => {
            const fp = STAND_FOOTPRINTS[code];
            return (
              <rect
                key={code}
                x={fp.x}
                y={507}
                width={fp.width}
                height={5}
                rx={2}
                fill="var(--color-ink)"
              />
            );
          })}
        </g>
      </g>
    </svg>
  );
});
