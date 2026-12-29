'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { seatKey } from './geometry';
import { formatLabel, type SeatLabels } from './labels';
import type {
  SeatFocusTarget,
  StandCode,
  TrackDirection,
  TrackDiscipline,
  TrackSurface,
} from './types';
import styles from './view-from-seat.module.css';
import { ViewScene } from './view-from-seat-scene';
import {
  buildViewProjection,
  isSameSeatView,
  lerpSeatView,
  seatView,
  type SeatViewMetrics,
} from './view-geometry';

const GLIDE_DURATION_MS = 320;
const easeOutCubicRail = (t: number): number => 1 - (1 - t) ** 3;

function readReducedMotion(): boolean {
  if (typeof window === 'undefined') return true;
  if (document.documentElement.dataset.motion === 'off') return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function useReducedMotionFlag(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => readReducedMotion());
  useEffect(() => {
    const sync = () => setReduced(readReducedMotion());
    sync();
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    mq.addEventListener('change', sync);
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] });
    return () => {
      mq.removeEventListener('change', sync);
      observer.disconnect();
    };
  }, []);
  return reduced;
}

export interface ViewFromSeatProps {
  stand: StandCode;
  seat: SeatFocusTarget | null;
  surface: TrackSurface;
  direction: TrackDirection;
  discipline?: TrackDiscipline;
  standName: string;
  labels: SeatLabels['view'];
  covered?: boolean;
  compact?: boolean;
}

function resolveViewCopy(
  labels: SeatLabels['view'],
  discipline: TrackDiscipline,
  surface: TrackSurface,
  stand: StandCode,
  seat: SeatFocusTarget | null,
  standName: string,
  distanceStr: string,
  heightStr: string,
): { caption: string; altText: string } {
  const seatCode = seat ? seatKey(seat.row, seat.number) : '';
  const surfaceText =
    discipline === 'banei'
      ? (labels.surfaceBanei ?? labels.surfaceDirt)
      : discipline === 'harness'
        ? (labels.surfaceHarness ?? (surface === 'turf' ? labels.surfaceTurf : labels.surfaceDirt))
        : surface === 'turf'
          ? labels.surfaceTurf
          : labels.surfaceDirt;
  const caption =
    stand === 'standing'
      ? formatLabel(labels.standingCaption, { stand: standName, surface: surfaceText, distance: distanceStr, height: heightStr })
      : seat
        ? formatLabel(labels.seatCaption, { stand: standName, seat: seatCode, surface: surfaceText, distance: distanceStr, height: heightStr })
        : formatLabel(labels.defaultCaption, { stand: standName, surface: surfaceText });
  const altText = seat
    ? formatLabel(labels.imgAltSeat, { stand: standName, seat: seatCode, surface: surfaceText, distance: distanceStr, height: heightStr })
    : formatLabel(labels.imgAltDefault, { stand: standName, surface: surfaceText });
  return { caption, altText };
}

export function ViewFromSeat({
  stand,
  seat,
  surface,
  direction,
  discipline = 'gallop',
  standName,
  labels,
  covered,
  compact = false,
}: ViewFromSeatProps) {
  const reduceMotion = useReducedMotionFlag();
  const targetRow = stand === 'standing' ? 'S' : (seat?.row ?? 'E');
  const targetNumber = stand === 'standing' ? 10 : (seat?.number ?? 10);
  const targetMetrics = useMemo(
    () => seatView(stand, targetRow, targetNumber, direction, covered),
    [stand, targetRow, targetNumber, direction, covered],
  );
  const [displayMetrics, setDisplayMetrics] = useState<SeatViewMetrics>(targetMetrics);
  const currentRef = useRef<SeatViewMetrics>(targetMetrics);

  useEffect(() => {
    if (reduceMotion) {
      currentRef.current = targetMetrics;
      return;
    }
    const from = currentRef.current;
    if (isSameSeatView(from, targetMetrics)) return;
    let rafId = 0;
    let startTime: number | null = null;
    const step = (now: number) => {
      if (startTime === null) startTime = now;
      const progress = Math.max(0, Math.min(1, (now - startTime) / GLIDE_DURATION_MS));
      const next = lerpSeatView(from, targetMetrics, easeOutCubicRail(progress));
      currentRef.current = next;
      setDisplayMetrics(next);
      if (progress < 1) rafId = window.requestAnimationFrame(step);
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [targetMetrics, reduceMotion]);

  const effectiveMetrics = reduceMotion ? targetMetrics : displayMetrics;
  const projection = useMemo(
    () => buildViewProjection(effectiveMetrics, surface, direction, discipline),
    [effectiveMetrics, surface, direction, discipline],
  );
  const { caption, altText } = resolveViewCopy(
    labels,
    discipline,
    surface,
    stand,
    seat,
    standName,
    String(Math.round(targetMetrics.distanceM)),
    targetMetrics.heightM.toFixed(1),
  );

  return (
    <figure className={compact ? `${styles.viewFigure} ${styles.viewFigureCompact}` : styles.viewFigure}>
      <div className={styles.viewFrame}>
        <ViewScene projection={projection} metrics={effectiveMetrics} altText={altText} />
      </div>
      <figcaption className={styles.viewCaption} aria-live="polite">
        {caption}
      </figcaption>
    </figure>
  );
}
