import type {
  FocusEvent,
  KeyboardEvent,
  MouseEvent,
  PointerEvent,
  RefObject,
} from 'react';
import {
  BLOCK_RANGES,
  SEAT_MAP_WIDTH,
  TRACK_BASE_RADIUS,
  buildTrackArcPath,
  getBlockRowLabels,
  getBlockTrackLabelPos,
  getBlockViewBox,
} from './geometry';
import { formatLabel, type SeatLabels } from './labels';
import styles from './seat-map.module.css';
import { SeatNodesLayer } from './seat-node';
import type {
  CurrencyCode,
  SeatBlock,
  SeatItem,
  SeatLocale,
  TrackSurface,
} from './types';

const TRACK_FILL: Record<TrackSurface, string> = {
  dirt: '#E3D3BD',
  turf: '#C6DBBD',
};

function countFreeInBlock(seats: readonly SeatItem[], block: SeatBlock): number {
  let count = 0;
  for (const seat of seats) {
    if (seat.block === block && seat.state === 'free') count += 1;
  }
  return count;
}

export interface SeatMapCanvasProps {
  svgRef: RefObject<SVGSVGElement | null>;
  zoomBlock: SeatBlock | 'all';
  isMobileOverview: boolean;
  surface: TrackSurface;
  validSeats: readonly SeatItem[];
  seatByKey: Map<string, SeatItem>;
  selectedIds: ReadonlySet<number | string>;
  activeKey: string | null;
  pressingKey: string | null;
  standName: string;
  priceMinor: number | undefined;
  currency: CurrencyCode;
  locale: SeatLocale;
  labels: SeatLabels;
  onFramePointerDown: (event: PointerEvent<HTMLDivElement>) => void;
  onFramePointerUp: (event: PointerEvent<HTMLDivElement>) => void;
  onFramePointerCancel: () => void;
  onFramePointerLeave: () => void;
  onSvgPointerDown: (event: PointerEvent<SVGSVGElement>) => void;
  onSvgPointerUp: () => void;
  onSvgClick: (event: MouseEvent<SVGSVGElement>) => void;
  onSvgKeyDown: (event: KeyboardEvent<SVGSVGElement>) => void;
  onSvgFocus: (event: FocusEvent<SVGSVGElement>) => void;
  onZoomBlock: (block: SeatBlock) => void;
}

export function SeatMapCanvas({
  svgRef,
  zoomBlock,
  isMobileOverview,
  surface,
  validSeats,
  seatByKey,
  selectedIds,
  activeKey,
  pressingKey,
  standName,
  priceMinor,
  currency,
  locale,
  labels,
  onFramePointerDown,
  onFramePointerUp,
  onFramePointerCancel,
  onFramePointerLeave,
  onSvgPointerDown,
  onSvgPointerUp,
  onSvgClick,
  onSvgKeyDown,
  onSvgFocus,
  onZoomBlock,
}: SeatMapCanvasProps) {
  const rowLabels = getBlockRowLabels(zoomBlock);
  const trackLabelPos = getBlockTrackLabelPos(zoomBlock);
  const trackHalfSpan = SEAT_MAP_WIDTH / 2 - 40;
  const isZoomed = zoomBlock !== 'all';

  return (
    <div
      className={isZoomed ? `${styles.mapFrame} ${styles.mapFrameZoomed}` : styles.mapFrame}
      onPointerDown={onFramePointerDown}
      onPointerUp={onFramePointerUp}
      onPointerCancel={onFramePointerCancel}
      onPointerLeave={onFramePointerLeave}
    >
      <div className={isMobileOverview ? styles.overviewTapWrap : undefined}>
        <svg
          ref={svgRef}
          className={isZoomed ? `${styles.mapSvg} ${styles.mapSvgZoomed}` : styles.mapSvg}
          viewBox={getBlockViewBox(zoomBlock).viewBox}
          role={isMobileOverview ? undefined : 'group'}
          aria-hidden={isMobileOverview ? 'true' : undefined}
          aria-label={isMobileOverview ? undefined : formatLabel(labels.map.groupAria, { stand: standName })}
          onPointerDown={isMobileOverview ? undefined : onSvgPointerDown}
          onPointerUp={isMobileOverview ? undefined : onSvgPointerUp}
          onClick={isMobileOverview ? undefined : onSvgClick}
          onKeyDown={isMobileOverview ? undefined : onSvgKeyDown}
          onFocus={isMobileOverview ? undefined : onSvgFocus}
        >
          <path
            d={buildTrackArcPath(TRACK_BASE_RADIUS - 6, trackHalfSpan)}
            fill="none"
            stroke={TRACK_FILL[surface]}
            strokeWidth="16"
          />
          <path
            d={buildTrackArcPath(TRACK_BASE_RADIUS + 4, trackHalfSpan)}
            fill="none"
            stroke="var(--color-ink)"
            strokeWidth="1.6"
          />
          <text
            x={trackLabelPos.x}
            y={trackLabelPos.y}
            textAnchor="middle"
            className={styles.trackLabel}
          >
            {labels.map.trackLabel}
          </text>
          {rowLabels.map((lbl) => (
            <text
              key={lbl.row}
              x={lbl.x}
              y={lbl.y}
              textAnchor="middle"
              className={styles.rowLabel}
              aria-hidden="true"
            >
              {lbl.row}
            </text>
          ))}
          <SeatNodesLayer
            seatByKey={seatByKey}
            selectedIds={selectedIds}
            activeKey={activeKey}
            visibleBlock={zoomBlock}
            interactive={!isMobileOverview}
            pressingKey={pressingKey}
            standName={standName}
            priceMinor={priceMinor}
            currency={currency}
            locale={locale}
            labels={labels}
          />
        </svg>

        {isMobileOverview && (
          <div className={styles.overviewOverlay} role="group" aria-label={labels.map.minimapAria}>
            {BLOCK_RANGES.map(({ block, start, end }) => (
              <button
                key={block}
                type="button"
                className={styles.overviewBlockBtn}
                aria-label={formatLabel(labels.map.minimapBlockAria, {
                  start,
                  end,
                  free: countFreeInBlock(validSeats, block),
                })}
                onClick={() => onZoomBlock(block)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
