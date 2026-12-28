import { expect, it } from 'vitest';
import {
  CENTER_Y,
  FINISH,
  HALF_WIDTH,
  LAP,
  LEFT_X,
  RADIUS,
  RIGHT_X,
  START,
  STRAIGHT_LENGTH,
  TRACK_HEIGHT,
  TRACK_WIDTH,
  trackPoint,
} from './index';
import { MAX_OFFSET } from './race-fixtures';

it('matches expected constants and oval dimensions', () => {
  expect(TRACK_WIDTH).toBe(1200);
  expect(TRACK_HEIGHT).toBe(600);
  expect(RADIUS).toBe(182);
  expect(STRAIGHT_LENGTH).toBe(540);
  expect(CENTER_Y).toBe(273);
  expect(LEFT_X).toBe(330);
  expect(RIGHT_X).toBe(870);
  expect(HALF_WIDTH).toBe(42);
  expect(START).toBe(40);
  expect(LAP).toBeCloseTo(2 * STRAIGHT_LENGTH + 2 * Math.PI * RADIUS, 8);
  expect(FINISH).toBeCloseTo(LAP + 510, 8);
});

it('stays inside track canvas bounds for all distances and lane offsets', () => {
  const offsets = [-HALF_WIDTH, -MAX_OFFSET, 0, MAX_OFFSET, HALF_WIDTH];
  for (const off of offsets) {
    for (let i = 0; i <= 200; i += 1) {
      const s = (LAP * i) / 200;
      const p = trackPoint(s, off);
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(TRACK_WIDTH);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(TRACK_HEIGHT);
    }
  }
});

it('reports bend correctly on straights and curves', () => {
  const halfArc = Math.PI * RADIUS;
  expect(trackPoint(0, 0).bend).toBe(false);
  expect(trackPoint(STRAIGHT_LENGTH * 0.5, 0).bend).toBe(false);
  expect(trackPoint(STRAIGHT_LENGTH + halfArc * 0.5, 0).bend).toBe(true);
  expect(trackPoint(STRAIGHT_LENGTH + halfArc + STRAIGHT_LENGTH * 0.5, 0).bend).toBe(false);
  expect(trackPoint(STRAIGHT_LENGTH + halfArc + STRAIGHT_LENGTH + halfArc * 0.5, 0).bend).toBe(
    true,
  );
});

it('is continuous across all four segment boundaries', () => {
  const halfArc = Math.PI * RADIUS;
  const boundaries = [
    STRAIGHT_LENGTH,
    STRAIGHT_LENGTH + halfArc,
    2 * STRAIGHT_LENGTH + halfArc,
    LAP,
  ];
  const eps = 1e-4;
  for (const off of [-MAX_OFFSET, 0, MAX_OFFSET]) {
    for (const b of boundaries) {
      const before = trackPoint(b - eps, off);
      const after = trackPoint(b + eps, off);
      expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(0.05);
    }
  }
});

it('wraps distances modulo LAP including negative values', () => {
  for (const s of [0, 123.4, STRAIGHT_LENGTH + 77, LAP - 10]) {
    const base = trackPoint(s, 12);
    const plusLap = trackPoint(s + LAP, 12);
    const minusLap = trackPoint(s - LAP, 12);
    expect(plusLap.x).toBeCloseTo(base.x, 8);
    expect(plusLap.y).toBeCloseTo(base.y, 8);
    expect(plusLap.angle).toBeCloseTo(base.angle, 8);
    expect(plusLap.bend).toBe(base.bend);
    expect(minusLap.x).toBeCloseTo(base.x, 8);
    expect(minusLap.y).toBeCloseTo(base.y, 8);
    expect(minusLap.angle).toBeCloseTo(base.angle, 8);
    expect(minusLap.bend).toBe(base.bend);
  }
});
