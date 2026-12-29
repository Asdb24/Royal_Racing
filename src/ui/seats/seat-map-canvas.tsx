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
  TRACK_BAND_RADIUS,
  TRACK_BAND_WIDTH,
  TRACK_RAIL_RADIUS,
  buildTrackArcPath,
  getBlockTrackLabelPos,
  getBlockViewBox,
} from './geometry';
import { formatLabel, type SeatLabels } from './labels';
import styles from './seat-map.module.css';
import { SeatMapRowHighlights, SeatMapRowLabels } from './seat-map-row-guides';
import { SeatNodesLayer } from './seat-node';
import {
  STRAIGHT_RAIL_Y,
  STRAIGHT_TRACK_BAND_HEIGHT,
  STRAIGHT_TRACK_BAND_Y,
  getStraightTrackLabelPos,
  getStraightViewBox,
} from './straight-geometry';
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
  straight?: boolean;
  validSeats: readonly SeatItem[];
  seatByKey: Map<string, SeatItem>;
  selectedIds: ReadonlySet<number | string>;
  activeKey: string | null;
  pressingKey: string | null;
  highlightedRows: ReadonlySet<string>;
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
  onSvgPointerMove: (event: PointerEvent<SVGSVGElement>) => void;
  onSvgClick: (event: MouseEvent<SVGSVGElement>) => void;
  onSvgKeyDown: (event: KeyboardEvent<SVGSVGElement>) => void;
  onSvgFocus: (event: FocusEvent<SVGSVGElement>) => void;
  onSvgBlur: (event: FocusEvent<SVGSVGElement>) => void;
  onZoomBlock: (block: SeatBlock) => void;
}

function TrackBand({
  straight,
  surface,
  zoomBlock,
  label,
}: {
  straight: boolean;
  surface: TrackSurface;
  zoomBlock: SeatBlock | 'all';
  label: string;
}) {
  if (straight) {
    const pos = getStraightTrackLabelPos(zoomBlock);
    const bandTop = STRAIGHT_TRACK_BAND_Y - STRAIGHT_TRACK_BAND_HEIGHT / 2;
    return (
      <g>
        <rect
          x="32"
          y={bandTop}
          width={SEAT_MAP_WIDTH - 64}
          height={STRAIGHT_TRACK_BAND_HEIGHT}
          rx="2"
          fill={TRACK_FILL[surface]}
        />
        <rect x="190" y={bandTop} width="16" height={STRAIGHT_TRACK_BAND_HEIGHT} fill="var(--color-ink)" fillOpacity="0.14" />
        <rect x="440" y={bandTop} width="24" height={STRAIGHT_TRACK_BAND_HEIGHT} fill="var(--color-ink)" fillOpacity="0.14" />
        <line x1="32" y1={STRAIGHT_RAIL_Y} x2={SEAT_MAP_WIDTH - 32} y2={STRAIGHT_RAIL_Y} stroke="var(--color-ink)" strokeWidth="1.6" />
        <text
          x={pos.x.toFixed(2)}
          y={pos.y.toFixed(2)}
          textAnchor="middle"
          dominantBaseline="central"
          className={styles.trackLabel}
          data-testid="seat-map-track-label"
        >
          {label}
        </text>
      </g>
    );
  }

  const pos = getBlockTrackLabelPos(zoomBlock);
  const trackHalfSpan = SEAT_MAP_WIDTH / 2 - 40;
  return (
    <g>
      <path
        data-testid="seat-map-track-band"
        d={buildTrackArcPath(TRACK_BAND_RADIUS, trackHalfSpan)}
        fill="none"
        stroke={TRACK_FILL[surface]}
        strokeWidth={TRACK_BAND_WIDTH}
      />
      <path
        d={buildTrackArcPath(TRACK_RAIL_RADIUS, trackHalfSpan)}
        fill="none"
        stroke="var(--color-ink)"
        strokeWidth="1.6"
      />
      <text
        x={pos.x.toFixed(2)}
        y={pos.y.toFixed(2)}
        textAnchor="middle"
        dominantBaseline="central"
        className={styles.trackLabel}
        data-testid="seat-map-track-label"
      >
        {label}
      </text>
    </g>
  );
}

export function SeatMapCanvas({
  svgRef,
  zoomBlock,
  isMobileOverview,
  surface,
  straight = false,
  validSeats,
  seatByKey,
  selectedIds,
  activeKey,
  pressingKey,
  highlightedRows,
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
  onSvgPointerMove,
  onSvgClick,
  onSvgKeyDown,
  onSvgFocus,
  onSvgBlur,
  onZoomBlock,
}: SeatMapCanvasProps) {
  const viewBox = straight ? getStraightViewBox(zoomBlock).viewBox : getBlockViewBox(zoomBlock).viewBox;
  const isZoomed = zoomBlock !== 'all';
  const trackLabel = straight ? (labels.map.straightTrackLabel ?? labels.map.trackLabel) : labels.map.trackLabel;

  return (
    <div
      className={isZoomed ? `${styles.mapFrame} ${styles.mapFrameZoomed}` : styles.mapFrame}
      data-testid="seat-map-frame"
      onPointerDown={onFramePointerDown}
      onPointerUp={onFramePointerUp}
      onPointerCancel={onFramePointerCancel}
      onPointerLeave={onFramePointerLeave}
    >
      <div className={isMobileOverview ? styles.overviewTapWrap : undefined}>
        <svg
          ref={svgRef}
          className={isZoomed ? `${styles.mapSvg} ${styles.mapSvgZoomed}` : styles.mapSvg}
          viewBox={viewBox}
          role={isMobileOverview ? undefined : 'group'}
          aria-hidden={isMobileOverview ? 'true' : undefined}
          aria-label={isMobileOverview ? undefined : formatLabel(labels.map.groupAria, { stand: standName })}
          data-track-shape={straight ? 'straight' : 'oval'}
          onPointerDown={isMobileOverview ? undefined : onSvgPointerDown}
          onPointerUp={isMobileOverview ? undefined : onSvgPointerUp}
          onPointerMove={isMobileOverview ? undefined : onSvgPointerMove}
          onClick={isMobileOverview ? undefined : onSvgClick}
          onKeyDown={isMobileOverview ? undefined : onSvgKeyDown}
          onFocus={isMobileOverview ? undefined : onSvgFocus}
          onBlur={isMobileOverview ? undefined : onSvgBlur}
        >
          <TrackBand straight={straight} surface={surface} zoomBlock={zoomBlock} label={trackLabel} />
          <SeatMapRowHighlights zoomBlock={zoomBlock} straight={straight} highlightedRows={highlightedRows} />
          <SeatMapRowLabels zoomBlock={zoomBlock} straight={straight} highlightedRows={highlightedRows} />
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
            straight={straight}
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
