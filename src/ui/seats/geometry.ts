import type { SeatBlock, SeatItem } from './types';

export const SEAT_ROWS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'] as const;
export const SEATS_PER_ROW = 20;
export const BLOCK_SIZE = 5;
export const BLOCK_COUNT = 4;

export const BLOCK_RANGES: readonly { block: SeatBlock; start: number; end: number }[] = [
  { block: 1, start: 1, end: 5 },
  { block: 2, start: 6, end: 10 },
  { block: 3, start: 11, end: 15 },
  { block: 4, start: 16, end: 20 },
];

export const SEAT_STEP_X = 27;
export const BLOCK_GAP_X = 16;
export const SEAT_RECT_SIZE = 21;
export const SEAT_HIT_WIDTH = SEAT_STEP_X;
export const SEAT_HIT_HEIGHT = 30;
export const SEAT_HALF_SPAN = (SEATS_PER_ROW * SEAT_STEP_X + (BLOCK_COUNT - 1) * BLOCK_GAP_X) / 2;

export const SEAT_MAP_WIDTH = SEATS_PER_ROW * SEAT_STEP_X + (BLOCK_COUNT - 1) * BLOCK_GAP_X + 90;
export const SEAT_MAP_HEIGHT = 398;
export const TRACK_BASE_RADIUS = 1300;
export const TRACK_BAND_RADIUS = TRACK_BASE_RADIUS - 12;
export const TRACK_BAND_WIDTH = 28;
export const TRACK_RAIL_RADIUS = TRACK_BASE_RADIUS + 2;
export const TRACK_TOP = 82;
export const TRACK_ORIGIN_Y = TRACK_TOP - 26 - TRACK_BASE_RADIUS;

export interface SeatPosition {
  key: string;
  row: (typeof SEAT_ROWS)[number];
  rowIndex: number;
  number: number;
  colIndex: number;
  block: SeatBlock;
  x: number;
  y: number;
  angleDeg: number;
}

export interface RowLabelPosition {
  row: (typeof SEAT_ROWS)[number];
  rowIndex: number;
  x: number;
  y: number;
}

export interface ViewBoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
  viewBox: string;
}

export function seatKey(row: string, number: number): string {
  return `${row.trim().toUpperCase()}${number}`;
}

export function rowIndex(row: string): number {
  const normalized = row.trim().toUpperCase();
  return SEAT_ROWS.indexOf(normalized as (typeof SEAT_ROWS)[number]);
}

export function getBlockForSeat(seatNumber: number): SeatBlock {
  const clamped = Math.max(1, Math.min(SEATS_PER_ROW, Math.floor(seatNumber)));
  return (Math.floor((clamped - 1) / BLOCK_SIZE) + 1) as SeatBlock;
}

export function rowRadius(rIdx: number): number {
  return TRACK_BASE_RADIUS + 30 + rIdx * 31 + Math.floor(rIdx / 3) * 7;
}

export function seatArcOffset(colIndex: number): number {
  return (
    -SEAT_HALF_SPAN +
    SEAT_STEP_X / 2 +
    colIndex * SEAT_STEP_X +
    Math.floor(colIndex / BLOCK_SIZE) * BLOCK_GAP_X
  );
}

export function pointOnArc(radius: number, arcOffset: number): { x: number; y: number; angleDeg: number } {
  const theta = arcOffset / radius;
  return {
    x: SEAT_MAP_WIDTH / 2 + radius * Math.sin(theta),
    y: TRACK_ORIGIN_Y + radius * Math.cos(theta),
    angleDeg: (-theta * 180) / Math.PI,
  };
}

export function buildTrackArcPath(radius: number, halfSpan: number): string {
  const theta = halfSpan / radius;
  const cx = SEAT_MAP_WIDTH / 2;
  const x1 = (cx - radius * Math.sin(theta)).toFixed(2);
  const y1 = (TRACK_ORIGIN_Y + radius * Math.cos(theta)).toFixed(2);
  const x2 = (cx + radius * Math.sin(theta)).toFixed(2);
  return `M${x1} ${y1}A${radius} ${radius} 0 0 0 ${x2} ${y1}`;
}

export function computeSeatPositions(): readonly SeatPosition[] {
  const positions: SeatPosition[] = [];
  for (let r = 0; r < SEAT_ROWS.length; r += 1) {
    const row = SEAT_ROWS[r];
    if (!row) continue;
    const radius = rowRadius(r);
    for (let c = 0; c < SEATS_PER_ROW; c += 1) {
      const point = pointOnArc(radius, seatArcOffset(c));
      const number = c + 1;
      positions.push({
        key: seatKey(row, number),
        row,
        rowIndex: r,
        number,
        colIndex: c,
        block: getBlockForSeat(number),
        x: point.x,
        y: point.y,
        angleDeg: point.angleDeg,
      });
    }
  }
  return positions;
}

function computeRowLabels(): readonly RowLabelPosition[] {
  return SEAT_ROWS.map((row, r) => {
    const radius = rowRadius(r);
    const point = pointOnArc(radius, -SEAT_HALF_SPAN - 16);
    return { row, rowIndex: r, x: point.x, y: point.y + 5 };
  });
}

const PRECOMPUTED_SEATS = computeSeatPositions();
const PRECOMPUTED_BY_KEY = new Map<string, SeatPosition>();
for (const pos of PRECOMPUTED_SEATS) {
  PRECOMPUTED_BY_KEY.set(pos.key, pos);
}

export const SEAT_ROW_LABELS: readonly RowLabelPosition[] = computeRowLabels();

export const SEAT_LAYOUT = {
  seats: PRECOMPUTED_SEATS,
  byKey: PRECOMPUTED_BY_KEY,
  rowLabels: SEAT_ROW_LABELS,
} as const;

export function getBlockRowLabels(block: SeatBlock | 'all'): readonly RowLabelPosition[] {
  if (block === 'all') return SEAT_ROW_LABELS;
  const firstCol = (block - 1) * BLOCK_SIZE + 1;
  return SEAT_ROWS.map((row, r) => {
    const seat = PRECOMPUTED_BY_KEY.get(seatKey(row, firstCol));
    return {
      row,
      rowIndex: r,
      x: seat ? seat.x - 19 : 0,
      y: seat ? seat.y + 5 : 0,
    };
  });
}

export function getBlockTrackLabelPos(block: SeatBlock | 'all'): { x: number; y: number; angleDeg: number } {
  if (block === 'all') {
    const point = pointOnArc(TRACK_BAND_RADIUS, 0);
    return { x: point.x, y: point.y, angleDeg: 0 };
  }
  const midColIndex = (block - 1) * BLOCK_SIZE + 2;
  const point = pointOnArc(TRACK_BAND_RADIUS, seatArcOffset(midColIndex));
  return { x: point.x, y: point.y, angleDeg: point.angleDeg };
}

function measureBlockBounds(block: SeatBlock, halfW: number, halfH: number) {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const s of PRECOMPUTED_SEATS) {
    if (s.block !== block) continue;
    minX = Math.min(minX, s.x - halfW);
    maxX = Math.max(maxX, s.x + halfW);
    minY = Math.min(minY, s.y - halfH);
    maxY = Math.max(maxY, s.y + halfH);
  }
  return { minX, maxX, minY, maxY };
}

export function getBlockOverviewBounds(block: SeatBlock): { x: number; y: number; width: number; height: number } {
  const { minX, maxX, minY, maxY } = measureBlockBounds(block, SEAT_RECT_SIZE / 2, SEAT_RECT_SIZE / 2);
  const pad = 6;
  const x = Math.max(0, minX - pad);
  const y = Math.max(0, minY - pad);
  return {
    x,
    y,
    width: Math.min(SEAT_MAP_WIDTH - x, maxX - minX + pad * 2),
    height: Math.min(SEAT_MAP_HEIGHT - y, maxY - minY + pad * 2),
  };
}

export function getBlockViewBox(block: SeatBlock | 'all'): ViewBoxRect {
  if (block === 'all') {
    return {
      x: 0,
      y: 0,
      width: SEAT_MAP_WIDTH,
      height: SEAT_MAP_HEIGHT,
      viewBox: `0 0 ${SEAT_MAP_WIDTH} ${SEAT_MAP_HEIGHT}`,
    };
  }
  const { minX, maxX, minY, maxY } = measureBlockBounds(block, SEAT_HIT_WIDTH / 2, SEAT_HIT_HEIGHT / 2);
  const trackLabel = getBlockTrackLabelPos(block);
  const x = Math.max(0, Math.floor(minX - 18));
  const y = Math.max(0, Math.floor(Math.min(minY - 58, trackLabel.y - 24)));
  const width = Math.min(SEAT_MAP_WIDTH - x, Math.ceil(maxX - minX + 36));
  const height = Math.min(SEAT_MAP_HEIGHT - y, Math.ceil(maxY - y + 18));
  return { x, y, width, height, viewBox: `${x} ${y} ${width} ${height}` };
}

export function pickDefaultMobileBlock(seats: readonly SeatItem[]): SeatBlock {
  const counts: Record<SeatBlock, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const seat of seats) {
    if (seat.state !== 'free') continue;
    const block = getBlockForSeat(seat.number);
    counts[block] += 1;
  }
  if (counts[2] > 0 || counts[3] > 0) {
    return counts[3] > counts[2] ? 3 : 2;
  }
  if (counts[1] > 0 || counts[4] > 0) {
    return counts[4] > counts[1] ? 4 : 1;
  }
  return 2;
}
