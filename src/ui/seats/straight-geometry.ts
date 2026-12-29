import {
  BLOCK_SIZE,
  SEAT_HIT_HEIGHT,
  SEAT_HIT_WIDTH,
  SEAT_MAP_HEIGHT,
  SEAT_MAP_WIDTH,
  SEAT_ROWS,
  SEATS_PER_ROW,
  getBlockForSeat,
  seatArcOffset,
  seatKey,
  type RowLabelPosition,
  type SeatPosition,
  type ViewBoxRect,
} from './geometry';
import type { SeatBlock } from './types';

export const STRAIGHT_TRACK_BAND_Y = 44;
export const STRAIGHT_TRACK_BAND_HEIGHT = 28;
export const STRAIGHT_RAIL_Y = STRAIGHT_TRACK_BAND_Y + STRAIGHT_TRACK_BAND_HEIGHT / 2;

export function straightRowY(rIdx: number): number {
  return 86 + rIdx * 31 + Math.floor(rIdx / 3) * 7;
}

function buildStraightSeats(): readonly SeatPosition[] {
  const cx = SEAT_MAP_WIDTH / 2;
  const out: SeatPosition[] = [];
  for (let r = 0; r < SEAT_ROWS.length; r += 1) {
    const row = SEAT_ROWS[r];
    if (!row) continue;
    const y = straightRowY(r);
    for (let c = 0; c < SEATS_PER_ROW; c += 1) {
      const number = c + 1;
      out.push({
        key: seatKey(row, number),
        row,
        rowIndex: r,
        number,
        colIndex: c,
        block: getBlockForSeat(number),
        x: cx + seatArcOffset(c),
        y,
        angleDeg: 0,
      });
    }
  }
  return out;
}

export const STRAIGHT_SEAT_POSITIONS: readonly SeatPosition[] = buildStraightSeats();

export function getStraightRowLabels(block: SeatBlock | 'all'): readonly RowLabelPosition[] {
  const cx = SEAT_MAP_WIDTH / 2;
  const firstColIndex = block === 'all' ? 0 : (block - 1) * BLOCK_SIZE;
  const x = cx + seatArcOffset(firstColIndex) - 21;
  return SEAT_ROWS.map((row, r) => ({
    row,
    rowIndex: r,
    x,
    y: straightRowY(r) + 5,
  }));
}

export function getStraightTrackLabelPos(block: SeatBlock | 'all'): { x: number; y: number } {
  const cx = SEAT_MAP_WIDTH / 2;
  if (block === 'all') {
    return { x: cx, y: STRAIGHT_TRACK_BAND_Y };
  }
  const midColIndex = (block - 1) * BLOCK_SIZE + 2;
  return { x: cx + seatArcOffset(midColIndex), y: STRAIGHT_TRACK_BAND_Y };
}

export function getStraightViewBox(block: SeatBlock | 'all'): ViewBoxRect {
  if (block === 'all') {
    return {
      x: 0,
      y: 0,
      width: SEAT_MAP_WIDTH,
      height: SEAT_MAP_HEIGHT,
      viewBox: `0 0 ${SEAT_MAP_WIDTH} ${SEAT_MAP_HEIGHT}`,
    };
  }
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const s of STRAIGHT_SEAT_POSITIONS) {
    if (s.block !== block) continue;
    minX = Math.min(minX, s.x - SEAT_HIT_WIDTH / 2);
    maxX = Math.max(maxX, s.x + SEAT_HIT_WIDTH / 2);
    maxY = Math.max(maxY, s.y + SEAT_HIT_HEIGHT / 2);
  }
  const x = Math.max(0, Math.floor(minX - 18));
  const y = 20;
  const width = Math.min(SEAT_MAP_WIDTH - x, Math.ceil(maxX - minX + 36));
  const height = Math.min(SEAT_MAP_HEIGHT - y, Math.ceil(maxY - y + 18));
  return { x, y, width, height, viewBox: `${x} ${y} ${width} ${height}` };
}
