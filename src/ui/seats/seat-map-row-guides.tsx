import { SEAT_ROWS } from './geometry';
import { buildRowHighlightArc, getRowHighlightRect, getRowLabelMarkers } from './row-labels';
import styles from './seat-map.module.css';
import type { SeatBlock } from './types';

export interface SeatMapRowHighlightsProps {
  zoomBlock: SeatBlock | 'all';
  straight: boolean;
  highlightedRows: ReadonlySet<string>;
}

export function SeatMapRowHighlights({
  zoomBlock,
  straight,
  highlightedRows,
}: SeatMapRowHighlightsProps) {
  if (highlightedRows.size === 0) return null;
  return (
    <g aria-hidden="true">
      {SEAT_ROWS.map((row, idx) => {
        if (!highlightedRows.has(row)) return null;
        if (straight) {
          const rect = getRowHighlightRect(idx, zoomBlock);
          return (
            <rect
              key={row}
              data-row-highlight={row}
              x={rect.x.toFixed(2)}
              y={rect.y.toFixed(2)}
              width={rect.width.toFixed(2)}
              height={rect.height}
              rx="6"
              className={styles.rowHighlightStraight}
            />
          );
        }
        return (
          <path
            key={row}
            data-row-highlight={row}
            d={buildRowHighlightArc(idx, zoomBlock)}
            fill="none"
            className={styles.rowHighlightArc}
          />
        );
      })}
    </g>
  );
}

export interface SeatMapRowLabelsProps {
  zoomBlock: SeatBlock | 'all';
  straight: boolean;
  highlightedRows: ReadonlySet<string>;
}

export function SeatMapRowLabels({
  zoomBlock,
  straight,
  highlightedRows,
}: SeatMapRowLabelsProps) {
  const markers = getRowLabelMarkers(zoomBlock, straight);
  const isZoomed = zoomBlock !== 'all';
  const pillHalf = isZoomed ? 7.5 : 8.5;

  return (
    <g aria-hidden="true">
      {markers.map((marker) => {
        const isActive = highlightedRows.has(marker.row);
        const cx = marker.x.toFixed(2);
        const cy = marker.y.toFixed(2);
        return (
          <g key={marker.key}>
            {isActive ? (
              <rect
                x={(marker.x - pillHalf).toFixed(2)}
                y={(marker.y - pillHalf).toFixed(2)}
                width={(pillHalf * 2).toFixed(2)}
                height={(pillHalf * 2).toFixed(2)}
                rx="4"
                className={styles.rowLabelBadge}
              />
            ) : null}
            <text
              x={cx}
              y={cy}
              textAnchor="middle"
              dominantBaseline="central"
              data-row-label={marker.row}
              data-slot={marker.slot}
              data-active={isActive ? 'true' : 'false'}
              className={
                isActive
                  ? `${styles.rowLabel} ${styles.rowLabelActive}`
                  : isZoomed
                    ? `${styles.rowLabel} ${styles.rowLabelZoomed}`
                    : styles.rowLabel
              }
            >
              {marker.row}
            </text>
          </g>
        );
      })}
    </g>
  );
}
