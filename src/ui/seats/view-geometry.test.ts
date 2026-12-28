import { describe, expect, it } from 'vitest';
import { buildViewProjection, isSameSeatView, lerpSeatView, seatView } from './view-geometry';

describe('seatView', () => {
  it('keeps finishX, trackY, and scale normalized within [0, 1]', () => {
    for (const stand of ['bend', 'main', 'finish', 'standing'] as const) {
      for (const row of ['A', 'E', 'I'] as const) {
        for (const num of [1, 10, 20]) {
          for (const dir of ['left', 'right'] as const) {
            const v = seatView(stand, row, num, dir);
            expect(v.finishX).toBeGreaterThanOrEqual(0);
            expect(v.finishX).toBeLessThanOrEqual(1);
            expect(v.trackY).toBeGreaterThanOrEqual(0);
            expect(v.trackY).toBeLessThanOrEqual(1);
            expect(v.scale).toBeGreaterThanOrEqual(0);
            expect(v.scale).toBeLessThanOrEqual(1);
            expect(Number.isFinite(v.distanceM)).toBe(true);
            expect(Number.isFinite(v.heightM)).toBe(true);
          }
        }
      }
    }
  });

  it('places the track lower in the frame (higher trackY) for higher rows', () => {
    const low = seatView('finish', 'A', 10, 'left');
    const mid = seatView('finish', 'E', 10, 'left');
    const high = seatView('finish', 'I', 10, 'left');
    expect(mid.trackY).toBeGreaterThan(low.trackY);
    expect(high.trackY).toBeGreaterThan(mid.trackY);
    expect(high.heightM).toBeGreaterThan(low.heightM);
    expect(high.distanceM).toBeGreaterThan(low.distanceM);
  });

  it('mirrors finishX horizontally when switching running direction', () => {
    const left = seatView('finish', 'E', 9, 'left');
    const right = seatView('finish', 'E', 12, 'right');
    expect(left.finishX).toBeCloseTo(1 - right.finishX, 5);
  });

  it('uses smaller scale at bend stand than main and finish stands', () => {
    const bend = seatView('bend', 'E', 10, 'left');
    const main = seatView('main', 'E', 10, 'left');
    const finish = seatView('finish', 'E', 10, 'left');
    expect(bend.scale).toBeLessThan(main.scale);
    expect(main.scale).toBeLessThan(finish.scale);
  });

  it('gives standing area a rail-side low eye level', () => {
    const standing = seatView('standing', 'S', 1, 'left');
    const rowA = seatView('finish', 'A', 10, 'left');
    expect(standing.distanceM).toBeLessThan(rowA.distanceM);
    expect(standing.heightM).toBeLessThan(rowA.heightM);
  });
});

describe('seatView guards and projections', () => {
  it('guards against invalid row letters and out-of-range seat numbers', () => {
    const weird = seatView('main', 'Z', 999, 'left');
    expect(Number.isFinite(weird.finishX)).toBe(true);
    expect(Number.isFinite(weird.trackY)).toBe(true);
    expect(Number.isFinite(weird.scale)).toBe(true);
    const neg = seatView('finish', '', -5, 'right');
    expect(Number.isFinite(neg.distanceM)).toBe(true);
    expect(Number.isFinite(neg.heightM)).toBe(true);
  });

  it('builds finite SVG projection bands and 5 horses for dirt and turf', () => {
    const dirt = buildViewProjection(seatView('finish', 'E', 10, 'left'), 'dirt', 'left');
    expect(dirt.trackColor).toBe('#E3D3BD');
    expect(dirt.horses).toHaveLength(5);
    expect(dirt.rails).toHaveLength(2);
    expect(Number.isFinite(dirt.finishPost.x)).toBe(true);

    const turf = buildViewProjection(seatView('bend', 'A', 1, 'right'), 'turf', 'right');
    expect(turf.trackColor).toBe('#C6DBBD');
    expect(turf.horses).toHaveLength(5);
  });

  it('draws roof fascia for covered stands and distinct foregrounds for row A vs row I', () => {
    const rowAMetrics = seatView('finish', 'A', 10, 'left', true);
    const rowIMetrics = seatView('finish', 'I', 10, 'left', true);
    const bendMetrics = seatView('bend', 'E', 10, 'left', false);
    const standingMetrics = seatView('standing', 'S', 10, 'left', false);
    const rowA = buildViewProjection(rowAMetrics, 'dirt', 'left');
    const rowI = buildViewProjection(rowIMetrics, 'dirt', 'left');
    const bend = buildViewProjection(bendMetrics, 'dirt', 'left');
    const standing = buildViewProjection(standingMetrics, 'dirt', 'left');
    expect(rowA.roof).not.toBeNull();
    expect(rowI.roof!.bottomY).toBeGreaterThan(rowA.roof!.bottomY);
    expect(bend.roof).toBeNull();
    expect(standing.roof).toBeNull();
    expect(rowA.foreground.kind).toBe('front-rail');
    expect(rowI.foreground.kind).toBe('tiers');
    expect(standing.foreground.kind).toBe('standing');
    const mid = lerpSeatView(rowAMetrics, rowIMetrics, 0.5);
    expect(mid.rowDepth).toBeCloseTo(4, 3);
    expect(isSameSeatView(rowAMetrics, rowIMetrics)).toBe(false);
    expect(isSameSeatView(rowAMetrics, seatView('finish', 'A', 10, 'left', true))).toBe(true);
  });
});

describe('Ban\'ei and Harness projections', () => {
  it('builds distinct straight Ban\'ei and Harness projections', () => {
    const banei = buildViewProjection(
      seatView('main', 'E', 10, 'straight', true),
      'dirt',
      'straight',
      'banei',
    );
    expect(banei.straight).toBe(true);
    expect(banei.discipline).toBe('banei');
    expect(banei.horses).toHaveLength(3);

    const harness = buildViewProjection(
      seatView('finish', 'E', 10, 'left', true),
      'dirt',
      'left',
      'harness',
    );
    expect(harness.straight).toBe(false);
    expect(harness.discipline).toBe('harness');
    expect(harness.horses).toHaveLength(5);
  });
});
