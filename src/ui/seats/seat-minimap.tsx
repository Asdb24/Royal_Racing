'use client';

import { memo, useMemo } from 'react';
import {
  BLOCK_RANGES,
  SEAT_LAYOUT,
  SEAT_MAP_WIDTH,
  TRACK_BASE_RADIUS,
  buildTrackArcPath,
  getBlockForSeat,
  getBlockOverviewBounds,
  seatKey,
} from './geometry';
import { formatLabel, type SeatLabels } from './labels';
import styles from './seat-minimap.module.css';
import type { SeatBlock, SeatItem } from './types';

function countFreeByBlock(seats: readonly SeatItem[]): Record<SeatBlock, number> {
  const counts: Record<SeatBlock, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const seat of seats) {
    if (seat.state !== 'free') continue;
    counts[getBlockForSeat(seat.number)] += 1;
  }
  return counts;
}

function dedupeSeats(seats: readonly SeatItem[]): SeatItem[] {
  const seen = new Set<string>();
  const out: SeatItem[] = [];
  for (const seat of seats) {
    const key = seatKey(seat.row, seat.number);
    if (seen.has(key) || !SEAT_LAYOUT.byKey.has(key)) continue;
    seen.add(key);
    out.push(seat);
  }
  return out;
}

function MinimapPreviewSvg({
  seats,
  selectedIds,
  zoomBlock,
}: {
  seats: readonly SeatItem[];
  selectedIds: ReadonlySet<number | string>;
  zoomBlock: SeatBlock | 'all';
}) {
  return (
    <svg viewBox="40 44 598 338" className={styles.minimapSvg} aria-hidden="true">
      <path
        d={buildTrackArcPath(TRACK_BASE_RADIUS + 4, SEAT_MAP_WIDTH / 2 - 40)}
        fill="none"
        stroke="var(--color-ink)"
        strokeWidth="6"
      />
      {BLOCK_RANGES.map(({ block }) => {
        const box = getBlockOverviewBounds(block);
        const active = zoomBlock === block;
        return (
          <rect
            key={block}
            x={box.x}
            y={box.y}
            width={box.width}
            height={box.height}
            rx="10"
            fill={active ? 'rgba(13, 51, 35, 0.12)' : 'rgba(239, 242, 236, 0.7)'}
            stroke={active ? 'var(--color-ink)' : 'var(--color-field)'}
            strokeWidth={active ? '9' : '3'}
          />
        );
      })}
      {seats.map((seat) => {
        const key = seatKey(seat.row, seat.number);
        const pos = SEAT_LAYOUT.byKey.get(key);
        if (!pos) return null;
        const isMine = selectedIds.has(seat.id);
        const fill = isMine
          ? seat.type === 'standard'
            ? 'var(--color-ink)'
            : 'var(--color-turf)'
          : seat.state === 'free'
            ? 'var(--color-surface)'
            : 'var(--color-field)';
        return (
          <circle
            key={key}
            cx={pos.x}
            cy={pos.y}
            r={isMine ? 8.5 : 5.5}
            fill={fill}
            stroke={isMine ? 'var(--color-paper)' : 'var(--color-muted)'}
            strokeWidth={isMine ? 2 : 1.2}
          />
        );
      })}
    </svg>
  );
}

function MinimapBlockNav({
  zoomBlock,
  restoreBlock,
  onZoomChange,
  labels,
}: {
  zoomBlock: SeatBlock | 'all';
  restoreBlock: SeatBlock;
  onZoomChange: (block: SeatBlock | 'all') => void;
  labels: SeatLabels['map'];
}) {
  const activeRange =
    zoomBlock === 'all' ? null : BLOCK_RANGES.find((r) => r.block === zoomBlock) ?? null;
  const headingText = activeRange
    ? formatLabel(labels.zoomBlockHeading, { start: activeRange.start, end: activeRange.end })
    : labels.zoomAll;
  const canPrev = zoomBlock !== 'all' && zoomBlock > 1;
  const canNext = zoomBlock !== 'all' && zoomBlock < 4;

  return (
    <div className={styles.blockNavRow}>
      <div className={styles.navBtnGroup}>
        <button
          type="button"
          className={styles.navBtn}
          disabled={!canPrev}
          aria-label={labels.prevBlock}
          onClick={() => canPrev && onZoomChange((zoomBlock - 1) as SeatBlock)}
        >
          <span aria-hidden="true">‹</span>
        </button>
        <span className={styles.activeBlockLabel}>{headingText}</span>
        <button
          type="button"
          className={styles.navBtn}
          disabled={!canNext}
          aria-label={labels.nextBlock}
          onClick={() => canNext && onZoomChange((zoomBlock + 1) as SeatBlock)}
        >
          <span aria-hidden="true">›</span>
        </button>
      </div>
      <button
        type="button"
        className={zoomBlock === 'all' ? `${styles.navBtn} ${styles.navBtnActive}` : styles.navBtn}
        aria-pressed={zoomBlock === 'all'}
        onClick={() => onZoomChange(zoomBlock === 'all' ? restoreBlock : 'all')}
      >
        {labels.zoomAll}
      </button>
    </div>
  );
}

export interface SeatMinimapProps {
  seats: readonly SeatItem[];
  selectedIds: ReadonlySet<number | string>;
  zoomBlock: SeatBlock | 'all';
  onZoomChange: (block: SeatBlock | 'all') => void;
  labels: SeatLabels['map'];
  isMobile?: boolean;
  restoreBlock?: SeatBlock;
}

export const SeatMinimap = memo(function SeatMinimap({
  seats,
  selectedIds,
  zoomBlock,
  onZoomChange,
  labels,
  isMobile = false,
  restoreBlock = 2,
}: SeatMinimapProps) {
  const uniqueSeats = useMemo(() => dedupeSeats(seats), [seats]);
  const freeCounts = useMemo(() => countFreeByBlock(uniqueSeats), [uniqueSeats]);
  const showMinimapPanel = isMobile || zoomBlock !== 'all';

  return (
    <div className={styles.controlsWrap}>
      <div className={styles.desktopZoomBar} role="group" aria-label={labels.zoomLabel}>
        <span className={styles.zoomLabel}>{labels.zoomLabel}:</span>
        <button
          type="button"
          className={styles.zoomBtn}
          aria-pressed={zoomBlock === 'all'}
          onClick={() => onZoomChange('all')}
        >
          {labels.zoomAll}
        </button>
        {BLOCK_RANGES.map(({ block, start, end }) => (
          <button
            key={block}
            type="button"
            className={styles.zoomBtn}
            aria-pressed={zoomBlock === block}
            onClick={() => onZoomChange(block)}
          >
            {formatLabel(labels.zoomBlock, { start, end })}
          </button>
        ))}
      </div>
      {showMinimapPanel && (
        <div className={styles.mobilePanel}>
          <div className={styles.minimapWrap}>
            <div className={styles.minimapInner}>
              <MinimapPreviewSvg seats={uniqueSeats} selectedIds={selectedIds} zoomBlock={zoomBlock} />
              <div className={styles.minimapGrid} role="group" aria-label={labels.minimapAria}>
                {BLOCK_RANGES.map(({ block, start, end }) => (
                  <button
                    key={block}
                    type="button"
                    className={styles.minimapBtn}
                    aria-pressed={zoomBlock === block}
                    aria-label={formatLabel(labels.minimapBlockAria, { start, end, free: freeCounts[block] })}
                    onClick={() => onZoomChange(block)}
                  />
                ))}
              </div>
            </div>
          </div>
          <MinimapBlockNav
            zoomBlock={zoomBlock}
            restoreBlock={restoreBlock}
            onZoomChange={onZoomChange}
            labels={labels}
          />
        </div>
      )}
    </div>
  );
});
