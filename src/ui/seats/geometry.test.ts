import { describe, expect, it } from 'vitest';
import {
  BLOCK_RANGES,
  BLOCK_SIZE,
  SEAT_HIT_HEIGHT,
  SEAT_HIT_WIDTH,
  SEAT_LAYOUT,
  SEAT_MAP_HEIGHT,
  SEAT_MAP_WIDTH,
  SEAT_ROW_LABELS,
  SEAT_ROWS,
  SEATS_PER_ROW,
  buildTrackArcPath,
  computeSeatPositions,
  getBlockForSeat,
  getBlockOverviewBounds,
  getBlockRowLabels,
  getBlockTrackLabelPos,
  getBlockViewBox,
  pickDefaultMobileBlock,
  rowIndex,
  seatKey,
} from './geometry';
import type { SeatItem } from './types';

describe('seat geometry', () => {
  it('generates 180 unique seats across 9 rows A-I and 4 blocks of 5', () => {
    const seats = computeSeatPositions();
    expect(SEAT_ROWS).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I']);
    expect(SEATS_PER_ROW).toBe(20);
    expect(BLOCK_SIZE).toBe(5);
    expect(seats).toHaveLength(180);
    expect(SEAT_LAYOUT.seats).toHaveLength(180);

    const keys = new Set(seats.map((s) => s.key));
    expect(keys.size).toBe(180);

    for (const row of SEAT_ROWS) {
      const inRow = seats.filter((s) => s.row === row);
      expect(inRow).toHaveLength(20);
      for (let b = 1; b <= 4; b += 1) {
        expect(inRow.filter((s) => s.block === b)).toHaveLength(5);
      }
    }
  });

  it('maps seat numbers to blocks 1..4 and row letters to indices', () => {
    expect(getBlockForSeat(1)).toBe(1);
    expect(getBlockForSeat(5)).toBe(1);
    expect(getBlockForSeat(6)).toBe(2);
    expect(getBlockForSeat(10)).toBe(2);
    expect(getBlockForSeat(11)).toBe(3);
    expect(getBlockForSeat(15)).toBe(3);
    expect(getBlockForSeat(16)).toBe(4);
    expect(getBlockForSeat(20)).toBe(4);
    expect(rowIndex('A')).toBe(0);
    expect(rowIndex('a')).toBe(0);
    expect(rowIndex('I')).toBe(8);
    expect(rowIndex('Z')).toBe(-1);
    expect(seatKey('E', 9)).toBe('E9');
  });
});

describe('seat geometry coordinates and viewBoxes', () => {
  it('is symmetric left-to-right around center and curves downward along the rail', () => {
    const centerX = SEAT_MAP_WIDTH / 2;
    const e1 = SEAT_LAYOUT.byKey.get('E1');
    const e20 = SEAT_LAYOUT.byKey.get('E20');
    const e10 = SEAT_LAYOUT.byKey.get('E10');
    const e11 = SEAT_LAYOUT.byKey.get('E11');

    expect(e1).toBeDefined();
    expect(e20).toBeDefined();
    expect(e10).toBeDefined();
    expect(e11).toBeDefined();

    expect(e1!.x + e20!.x).toBeCloseTo(centerX * 2, 4);
    expect(e1!.y).toBeCloseTo(e20!.y, 4);
    expect(e1!.angleDeg).toBeCloseTo(-e20!.angleDeg, 4);

    // Center seats sit lower (larger y) than outer seats on the downward-bulging arc
    expect(e10!.y).toBeGreaterThan(e1!.y);
    expect(e11!.y).toBeGreaterThan(e20!.y);

    // Outer rows sit below inner rows
    const a10 = SEAT_LAYOUT.byKey.get('A10')!;
    const i10 = SEAT_LAYOUT.byKey.get('I10')!;
    expect(i10.y).toBeGreaterThan(a10.y);
  });

  it('keeps all seats and row labels inside the full viewBox bounds', () => {
    expect(SEAT_ROW_LABELS).toHaveLength(9);
    for (const s of SEAT_LAYOUT.seats) {
      expect(s.x).toBeGreaterThan(12);
      expect(s.x).toBeLessThan(SEAT_MAP_WIDTH - 12);
      expect(s.y).toBeGreaterThan(20);
      expect(s.y).toBeLessThan(SEAT_MAP_HEIGHT - 12);
    }
    for (const label of SEAT_ROW_LABELS) {
      expect(label.x).toBeGreaterThan(0);
      expect(label.y).toBeGreaterThan(0);
      expect(label.y).toBeLessThan(SEAT_MAP_HEIGHT);
    }
  });

  it('builds valid SVG arc path strings', () => {
    const d = buildTrackArcPath(1294, SEAT_MAP_WIDTH / 2 - 40);
    expect(d).toMatch(/^M[\d.\s-]+A1294 1294 0 0 0 [\d.\s-]+$/);
  });
});

describe('block zoom and mobile helpers', () => {
  it('computes block zoom viewBoxes that contain every seat and enlarge seats at 360px', () => {
    const full = getBlockViewBox('all');
    expect(full.width).toBe(SEAT_MAP_WIDTH);
    expect(full.height).toBe(SEAT_MAP_HEIGHT);

    for (const block of [1, 2, 3, 4] as const) {
      const box = getBlockViewBox(block);
      const blockSeats = SEAT_LAYOUT.seats.filter((s) => s.block === block);
      for (const s of blockSeats) {
        expect(s.x - 10.5).toBeGreaterThanOrEqual(box.x);
        expect(s.x + 10.5).toBeLessThanOrEqual(box.x + box.width);
        expect(s.y - 10.5).toBeGreaterThanOrEqual(box.y);
        expect(s.y + 10.5).toBeLessThanOrEqual(box.y + box.height);
      }
      // At 324px SVG render width (360px viewport - 36px padding), visual seat >= 24px and hit rect >= 44px
      const renderedSeatSize = (21 / box.width) * 324;
      expect(renderedSeatSize).toBeGreaterThanOrEqual(24);
      const hitW360 = (SEAT_HIT_WIDTH / box.width) * 324;
      const hitH360 = (SEAT_HIT_HEIGHT / box.width) * 324;
      expect(hitW360).toBeGreaterThanOrEqual(44);
      expect(hitH360).toBeGreaterThanOrEqual(44);
      // Even at 320px viewport (284px SVG width), hit rect >= 44px
      expect((SEAT_HIT_WIDTH / box.width) * 284).toBeGreaterThanOrEqual(44);
    }
  });

  it('computes block row labels, track label position, overview bounds, and default mobile block', () => {
    expect(BLOCK_RANGES).toHaveLength(4);
    expect(getBlockRowLabels('all')).toBe(SEAT_ROW_LABELS);
    const b2Rows = getBlockRowLabels(2);
    expect(b2Rows).toHaveLength(9);
    const a6 = SEAT_LAYOUT.byKey.get('A6')!;
    expect(b2Rows[0]!.x).toBeLessThan(a6.x);
    expect(getBlockTrackLabelPos(2).y).toBeLessThan(a6.y);
    const ov = getBlockOverviewBounds(3);
    expect(ov.width).toBeGreaterThan(100);
    expect(ov.height).toBeGreaterThan(200);

    const makeBlockSeats = (freeByBlock: Record<1 | 2 | 3 | 4, number>): SeatItem[] => {
      const out: SeatItem[] = [];
      for (const b of [1, 2, 3, 4] as const) {
        const start = (b - 1) * 5 + 1;
        for (let i = 0; i < 5; i += 1) {
          out.push({
            id: `A${start + i}`,
            row: 'A',
            number: start + i,
            block: b,
            type: 'standard',
            state: i < freeByBlock[b] ? 'free' : 'sold',
          });
        }
      }
      return out;
    };

    expect(pickDefaultMobileBlock(makeBlockSeats({ 1: 5, 2: 2, 3: 4, 4: 5 }))).toBe(3);
    expect(pickDefaultMobileBlock(makeBlockSeats({ 1: 5, 2: 3, 3: 3, 4: 5 }))).toBe(2);
    expect(pickDefaultMobileBlock(makeBlockSeats({ 1: 1, 2: 0, 3: 0, 4: 4 }))).toBe(4);
    expect(pickDefaultMobileBlock(makeBlockSeats({ 1: 3, 2: 0, 3: 0, 4: 1 }))).toBe(1);
    expect(pickDefaultMobileBlock(makeBlockSeats({ 1: 0, 2: 0, 3: 0, 4: 0 }))).toBe(2);
  });
});
