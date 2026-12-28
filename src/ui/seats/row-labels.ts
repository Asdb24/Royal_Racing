import {
  BLOCK_GAP_X,
  BLOCK_SIZE,
  SEAT_HALF_SPAN,
  SEAT_MAP_WIDTH,
  SEAT_ROWS,
  SEAT_STEP_X,
  TRACK_ORIGIN_Y,
  pointOnArc,
  rowRadius,
  seatArcOffset,
} from './geometry';
import { straightRowY } from './straight-geometry';
import type { SeatBlock } from './types';

export type RowLabelSlot = 'left' | 'aisle-1' | 'aisle-2' | 'aisle-3' | 'right';

export interface RowLabelMarker {
  key: string;
  row: (typeof SEAT_ROWS)[number];
  rowIndex: number;
  x: number;
  y: number;
  slot: RowLabelSlot;
}

const OVERVIEW_SLOTS: readonly { slot: RowLabelSlot; offset: number }[] = [
  { slot: 'left', offset: -SEAT_HALF_SPAN - 16 },
  { slot: 'aisle-1', offset: -SEAT_HALF_SPAN + 5 * SEAT_STEP_X + BLOCK_GAP_X / 2 },
  { slot: 'aisle-2', offset: 0 },
  { slot: 'aisle-3', offset: SEAT_HALF_SPAN - 5 * SEAT_STEP_X - BLOCK_GAP_X / 2 },
  { slot: 'right', offset: SEAT_HALF_SPAN + 16 },
];

function getBlockOffsets(block: SeatBlock): readonly { slot: RowLabelSlot; offset: number }[] {
  const firstCol = (block - 1) * BLOCK_SIZE;
  const lastCol = firstCol + BLOCK_SIZE - 1;
  return [
    { slot: 'left', offset: seatArcOffset(firstCol) - 18 },
    { slot: 'right', offset: seatArcOffset(lastCol) + 18 },
  ];
}

export function getRowLabelMarkers(
  block: SeatBlock | 'all',
  straight: boolean,
): readonly RowLabelMarker[] {
  const slots = block === 'all' ? OVERVIEW_SLOTS : getBlockOffsets(block);
  const cx = SEAT_MAP_WIDTH / 2;
  const out: RowLabelMarker[] = [];

  for (let r = 0; r < SEAT_ROWS.length; r += 1) {
    const row = SEAT_ROWS[r]!;
    if (straight) {
      const y = straightRowY(r);
      for (const s of slots) {
        out.push({ key: `${row}-${s.slot}`, row, rowIndex: r, x: cx + s.offset, y, slot: s.slot });
      }
      continue;
    }
    const radius = rowRadius(r);
    for (const s of slots) {
      const pt = pointOnArc(radius, s.offset);
      out.push({ key: `${row}-${s.slot}`, row, rowIndex: r, x: pt.x, y: pt.y, slot: s.slot });
    }
  }
  return out;
}

export function buildRowHighlightArc(rowIdx: number, block: SeatBlock | 'all'): string {
  const radius = rowRadius(rowIdx);
  const cx = SEAT_MAP_WIDTH / 2;
  const startOffset =
    block === 'all' ? -SEAT_HALF_SPAN - 10 : seatArcOffset((block - 1) * BLOCK_SIZE) - 16;
  const endOffset =
    block === 'all' ? SEAT_HALF_SPAN + 10 : seatArcOffset((block - 1) * BLOCK_SIZE + BLOCK_SIZE - 1) + 16;
  const t1 = startOffset / radius;
  const t2 = endOffset / radius;
  const x1 = (cx + radius * Math.sin(t1)).toFixed(2);
  const y1 = (TRACK_ORIGIN_Y + radius * Math.cos(t1)).toFixed(2);
  const x2 = (cx + radius * Math.sin(t2)).toFixed(2);
  const y2 = (TRACK_ORIGIN_Y + radius * Math.cos(t2)).toFixed(2);
  return `M${x1} ${y1}A${radius} ${radius} 0 0 0 ${x2} ${y2}`;
}

export function getRowHighlightRect(rowIdx: number, block: SeatBlock | 'all') {
  const cx = SEAT_MAP_WIDTH / 2;
  const startOffset =
    block === 'all' ? -SEAT_HALF_SPAN - 10 : seatArcOffset((block - 1) * BLOCK_SIZE) - 16;
  const endOffset =
    block === 'all' ? SEAT_HALF_SPAN + 10 : seatArcOffset((block - 1) * BLOCK_SIZE + BLOCK_SIZE - 1) + 16;
  return {
    x: cx + startOffset,
    y: straightRowY(rowIdx) - 14,
    width: endOffset - startOffset,
    height: 28,
  };
}
