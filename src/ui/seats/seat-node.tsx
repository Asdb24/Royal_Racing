import { memo, type CSSProperties } from 'react';
import {
  SEAT_HIT_HEIGHT,
  SEAT_HIT_WIDTH,
  SEAT_LAYOUT,
  getBlockOverviewBounds,
} from './geometry';
import { SeatGlyph } from './seat-glyphs';
import styles from './seat-map.module.css';
import { formatSeatAriaLabel } from './seat-navigation';
import type { SeatLabels } from './labels';
import type { CurrencyCode, SeatBlock, SeatItem, SeatLocale, SeatState, SeatType } from './types';

export interface SeatNodeProps {
  posKey: string;
  x: number;
  y: number;
  angleDeg: number;
  state: SeatState;
  type: SeatType;
  isActive: boolean;
  zoomed: boolean;
  isPressing: boolean;
  ariaLabel: string;
}

export const SeatNode = memo(function SeatNode({
  posKey,
  x,
  y,
  angleDeg,
  state,
  type,
  isActive,
  zoomed,
  isPressing,
  ariaLabel,
}: SeatNodeProps) {
  const isUnavailable = state === 'sold' || state === 'held';
  const isSelected = state === 'mine';
  const nodeClass = isSelected
    ? `${styles.seatNode} ${styles.seatNodeSelected}`
    : styles.seatNode;

  const seatStyle = {
    '--seat-x': `${x.toFixed(1)}px`,
    '--seat-y': `${y.toFixed(1)}px`,
    '--seat-rot': `${angleDeg.toFixed(1)}deg`,
  } as CSSProperties;

  return (
    <g
      className={nodeClass}
      style={seatStyle}
      data-seat-key={posKey}
      data-pressing={isPressing && !isUnavailable ? 'true' : undefined}
      role="button"
      tabIndex={isActive ? 0 : -1}
      aria-label={ariaLabel}
      aria-pressed={isUnavailable ? undefined : isSelected}
      aria-disabled={isUnavailable ? 'true' : undefined}
      transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${angleDeg.toFixed(1)})`}
    >
      {zoomed && (
        <rect
          className={styles.seatHit}
          x={-SEAT_HIT_WIDTH / 2}
          y={-SEAT_HIT_HEIGHT / 2}
          width={SEAT_HIT_WIDTH}
          height={SEAT_HIT_HEIGHT}
        />
      )}
      <g className={styles.seatInner}>
        <rect
          className={styles.seatFocusRing}
          x="-13"
          y="-13"
          width="26"
          height="26"
          rx={type === 'companion' ? 9 : 6}
        />
        <SeatGlyph state={state} type={type} bgClassName={styles.seatBg} />
      </g>
    </g>
  );
});

export interface SeatNodesLayerProps {
  seatByKey: Map<string, SeatItem>;
  selectedIds: ReadonlySet<number | string>;
  activeKey: string | null;
  visibleBlock: SeatBlock | 'all';
  interactive: boolean;
  pressingKey: string | null;
  standName: string;
  priceMinor: number | undefined;
  currency: CurrencyCode;
  locale: SeatLocale;
  labels: SeatLabels;
}

export function SeatNodesLayer({
  seatByKey,
  selectedIds,
  activeKey,
  visibleBlock,
  interactive,
  pressingKey,
  standName,
  priceMinor,
  currency,
  locale,
  labels,
}: SeatNodesLayerProps) {
  const isZoomed = visibleBlock !== 'all';
  return (
    <>
      {SEAT_LAYOUT.seats.map((pos) => {
        if (isZoomed && pos.block !== visibleBlock) return null;
        const seat = seatByKey.get(pos.key);
        if (!seat) return null;
        const effectiveState: SeatState = selectedIds.has(seat.id) ? 'mine' : seat.state;
        if (!interactive) {
          const overviewStyle = {
            '--seat-x': `${pos.x.toFixed(1)}px`,
            '--seat-y': `${pos.y.toFixed(1)}px`,
            '--seat-rot': `${pos.angleDeg.toFixed(1)}deg`,
          } as CSSProperties;
          return (
            <g
              key={pos.key}
              className={styles.overviewSeat}
              style={overviewStyle}
              transform={`translate(${pos.x.toFixed(1)} ${pos.y.toFixed(1)}) rotate(${pos.angleDeg.toFixed(1)})`}
              aria-hidden="true"
            >
              <SeatGlyph state={effectiveState} type={seat.type} />
            </g>
          );
        }
        return (
          <SeatNode
            key={pos.key}
            posKey={pos.key}
            x={pos.x}
            y={pos.y}
            angleDeg={pos.angleDeg}
            state={effectiveState}
            type={seat.type}
            isActive={activeKey === pos.key}
            zoomed={isZoomed}
            isPressing={pressingKey === pos.key}
            ariaLabel={formatSeatAriaLabel(
              { ...seat, state: effectiveState },
              standName,
              priceMinor,
              currency,
              locale,
              labels,
            )}
          />
        );
      })}
    </>
  );
}

export function OverviewBlockOutline({ block }: { block: SeatBlock }) {
  const b = getBlockOverviewBounds(block);
  return (
    <rect
      x={b.x}
      y={b.y}
      width={b.width}
      height={b.height}
      rx="10"
      fill="rgba(13, 51, 35, 0.06)"
      stroke="var(--color-ink)"
      strokeWidth="6"
    />
  );
}
