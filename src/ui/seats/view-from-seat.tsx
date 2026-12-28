'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { seatKey } from './geometry';
import { formatLabel, type SeatLabels } from './labels';
import type { SeatFocusTarget, StandCode, TrackDirection, TrackSurface } from './types';
import styles from './view-from-seat.module.css';
import {
  VIEW_HEIGHT,
  VIEW_WIDTH,
  buildViewProjection,
  isSameSeatView,
  lerpSeatView,
  seatView,
  type ProjectedRoof,
  type ProjectedSeatTier,
  type SeatViewMetrics,
  type ViewForeground,
  type ViewProjection,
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

function buildTierSeatsPath(tier: ProjectedSeatTier): string {
  const pitch = tier.seatWidth + tier.seatGap;
  const count = Math.ceil(VIEW_WIDTH / pitch) + 2;
  const w = tier.seatWidth;
  const h = tier.seatHeight;
  const r = 1.6;
  const y = tier.seatTopY;
  const parts: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const x = tier.offsetX - pitch + i * pitch;
    parts.push(
      `M${(x + r).toFixed(1)} ${y.toFixed(1)}h${(w - r * 2).toFixed(1)}a${r} ${r} 0 0 1 ${r} ${r}v${(h - r * 2).toFixed(1)}a${r} ${r} 0 0 1 -${r} ${r}h-${(w - r * 2).toFixed(1)}a${r} ${r} 0 0 1 -${r} -${r}v-${(h - r * 2).toFixed(1)}a${r} ${r} 0 0 1 ${r} -${r}z`,
    );
  }
  return parts.join('');
}

function ViewRoof({ roof }: { roof: ProjectedRoof }) {
  const deckBottom = Math.max(0, roof.bottomY - roof.fasciaHeight);
  const beamPath = roof.beams
    .map((b) => `M${b.xTop.toFixed(1)} 0L${b.xBottom.toFixed(1)} ${deckBottom.toFixed(1)}`)
    .join('');
  return (
    <g data-testid="view-roof" aria-hidden="true">
      <rect x="0" y="0" width={VIEW_WIDTH} height={deckBottom} fill="#143326" />
      <path d={beamPath} stroke="#255440" strokeWidth="2.4" fill="none" />
      <rect x="0" y={deckBottom} width={VIEW_WIDTH} height={roof.fasciaHeight} fill="#0D3323" />
      <line x1="0" y1={deckBottom} x2={VIEW_WIDTH} y2={deckBottom} stroke="#4C735F" strokeWidth="1" />
    </g>
  );
}

function ViewForegroundLayer({ foreground, apronBottomY }: { foreground: ViewForeground; apronBottomY: number }) {
  if (foreground.kind === 'standing') {
    return (
      <g data-testid="view-foreground-standing" aria-hidden="true">
        <line x1="0" y1={apronBottomY} x2={VIEW_WIDTH} y2={apronBottomY} stroke="#B8C4B6" strokeWidth="1" />
        <rect x="0" y={apronBottomY} width={VIEW_WIDTH} height={Math.max(0, VIEW_HEIGHT - apronBottomY)} fill="#CFD6CC" />
      </g>
    );
  }
  if (foreground.kind === 'front-rail') {
    const railTop = foreground.parapetTopY;
    const postsPath = Array.from({ length: 9 }, (_, i) => `M${16 + i * 36} ${railTop}V${railTop + 14}`).join('');
    return (
      <g data-testid="view-foreground-front-rail" aria-hidden="true">
        <rect x="0" y={railTop + 14} width={VIEW_WIDTH} height={Math.max(0, VIEW_HEIGHT - railTop - 14)} fill="#A3B3A5" />
        <rect x="0" y={railTop + 12} width={VIEW_WIDTH} height="5" fill="#DCE2D9" />
        <path d={`M0 ${railTop}H${VIEW_WIDTH}M0 ${railTop + 6.5}H${VIEW_WIDTH}`} stroke="#0D3323" strokeWidth="1.8" fill="none" />
        <path d={postsPath} stroke="#0D3323" strokeWidth="2" fill="none" />
      </g>
    );
  }
  return (
    <g data-testid="view-foreground-tiers" aria-hidden="true">
      {foreground.tiers.map((tier, idx) => (
        <g key={idx}>
          <rect x="0" y={tier.deckY} width={VIEW_WIDTH} height={tier.deckHeight + 1} fill="#DCE1D8" />
          <line x1="0" y1={tier.deckY} x2={VIEW_WIDTH} y2={tier.deckY} stroke="#6F8077" strokeWidth="0.9" />
          <path d={buildTierSeatsPath(tier)} fill={tier.shade} stroke="#3F5249" strokeWidth="0.7" />
        </g>
      ))}
    </g>
  );
}

function ViewScene({ projection, metrics, altText }: { projection: ViewProjection; metrics: SeatViewMetrics; altText: string }) {
  return (
    <svg
      className={styles.viewSvg}
      viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
      role="img"
      aria-label={altText}
      data-finish-x={metrics.finishX.toFixed(4)}
      data-track-y={metrics.trackY.toFixed(4)}
      data-row-depth={metrics.rowDepth.toFixed(2)}
      data-roof-drop={metrics.roofDrop.toFixed(2)}
      data-foreground={projection.foreground.kind}
    >
      <rect width={VIEW_WIDTH} height={VIEW_HEIGHT} fill="var(--color-mist)" />
      <path d="M0 58V44Q40 34 84 42T170 39T250 43T320 36V58Z" fill="#A9BFAE" />
      <path d="M0 58V50Q60 43 130 50T320 47V58Z" fill="#7FA08A" />
      <rect y={projection.farInfieldTopY} width={VIEW_WIDTH} height={Math.max(0, projection.farInfieldBottomY - projection.farInfieldTopY)} fill="#A8C6A0" />
      <rect y={projection.farInfieldBottomY} width={VIEW_WIDTH} height={Math.max(0, projection.nearInfieldBottomY - projection.farInfieldBottomY)} fill="#C6DBBD" />
      <rect y={projection.nearInfieldBottomY} width={VIEW_WIDTH} height={Math.max(0, projection.trackBottomY - projection.nearInfieldBottomY)} fill={projection.trackColor} />
      <rect y={projection.trackBottomY} width={VIEW_WIDTH} height={Math.max(0, projection.apronBottomY - projection.trackBottomY)} fill="#E2E7DE" />
      <line x1="0" y1={projection.trackBottomY} x2={VIEW_WIDTH} y2={projection.trackBottomY} stroke="#7F8E84" strokeWidth="0.9" />
      {projection.rails.map((rail, idx) => (
        <g key={idx}>
          <path d={`M0 ${rail.topY.toFixed(1)}H${VIEW_WIDTH}`} stroke="#0D3323" strokeWidth={rail.strokeWidth} />
          <path d={rail.posts.map((p) => `M${p.x.toFixed(1)} ${p.y1.toFixed(1)}L${p.x.toFixed(1)} ${p.y2.toFixed(1)}`).join('')} stroke="#0D3323" strokeWidth={rail.postWidth} fill="none" />
        </g>
      ))}
      {projection.horses.map((horse, idx) => {
        const hs = {
          '--hx': `${horse.x.toFixed(1)}px`,
          '--hy': `${horse.y.toFixed(1)}px`,
          '--hsx': horse.scale.toFixed(3),
          '--hsy': Math.abs(horse.scale).toFixed(3),
        } as CSSProperties;
        return (
          <g key={idx} className={styles.horseGroup} style={hs} transform={`translate(${horse.x.toFixed(1)} ${horse.y.toFixed(1)}) scale(${horse.scale.toFixed(3)} ${Math.abs(horse.scale).toFixed(3)})`}>
            <path d="M-1.9 -1.5Q-2.2 -2.5 -1 -2.5H.9L1.8 -3.4L2.7 -3.1L2.5 -2.6L1.9 -2.5L1.3 -1.5Z" fill={horse.coat} />
            <path d="M-1.6 -1.6L-2.3 0M-1.2 -1.6L-.7 0M1 -1.6L2 -.3M.7 -1.6L.2 0" stroke={horse.coat} strokeWidth="0.3" />
            <path d="M-.7 -2.5L.1 -3.7L1 -3.2L.5 -2.4Z" fill={horse.silkPrimary} stroke="#0D3323" strokeWidth="0.08" />
            <circle cx=".9" cy="-3.7" r=".38" fill={horse.silkCap} />
          </g>
        );
      })}
      <path d={`M${projection.finishPost.x.toFixed(1)} ${projection.finishPost.railY.toFixed(1)}L${projection.finishPost.x.toFixed(1)} ${projection.finishPost.bottomY.toFixed(1)}`} stroke="#9E1B1E" strokeWidth="2.4" />
      <path d={`M${projection.finishPost.x.toFixed(1)} ${projection.finishPost.railY.toFixed(1)}L${projection.finishPost.x.toFixed(1)} ${projection.finishPost.topY.toFixed(1)}`} stroke="#0D3323" strokeWidth="2.4" />
      <circle cx={projection.finishPost.x} cy={projection.finishPost.globeY} r="5.5" fill="#9E1B1E" />
      <ViewForegroundLayer foreground={projection.foreground} apronBottomY={projection.apronBottomY} />
      {projection.roof && <ViewRoof roof={projection.roof} />}
    </svg>
  );
}

export interface ViewFromSeatProps {
  stand: StandCode;
  seat: SeatFocusTarget | null;
  surface: TrackSurface;
  direction: TrackDirection;
  standName: string;
  labels: SeatLabels['view'];
  covered?: boolean;
  compact?: boolean;
}

export function ViewFromSeat({
  stand, seat, surface, direction, standName, labels, covered, compact = false,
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
  const projection = useMemo(() => buildViewProjection(effectiveMetrics, surface, direction), [effectiveMetrics, surface, direction]);
  const surfaceText = surface === 'turf' ? labels.surfaceTurf : labels.surfaceDirt;
  const distanceStr = String(Math.round(targetMetrics.distanceM));
  const heightStr = targetMetrics.heightM.toFixed(1);
  const seatCode = seat ? seatKey(seat.row, seat.number) : '';
  const caption =
    stand === 'standing'
      ? formatLabel(labels.standingCaption, { stand: standName, surface: surfaceText, distance: distanceStr, height: heightStr })
      : seat
        ? formatLabel(labels.seatCaption, { stand: standName, seat: seatCode, surface: surfaceText, distance: distanceStr, height: heightStr })
        : formatLabel(labels.defaultCaption, { stand: standName, surface: surfaceText });
  const altText = seat
    ? formatLabel(labels.imgAltSeat, { stand: standName, seat: seatCode, surface: surfaceText, distance: distanceStr, height: heightStr })
    : formatLabel(labels.imgAltDefault, { stand: standName, surface: surfaceText });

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
