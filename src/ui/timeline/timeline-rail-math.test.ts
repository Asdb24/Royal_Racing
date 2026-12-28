import { describe, expect, it } from 'vitest';
import {
  computeTimelineRailState,
  extractTimelineYears,
} from './timeline-rail-math';

const SAMPLE_EVENTS = [
  { id: 1, year: 1933, kind: 'founding' as const, featured: true },
  { id: 2, year: 1946, kind: 'building' as const, featured: false },
  { id: 3, year: 1998, kind: 'shock' as const, featured: true },
  { id: 4, year: 2007, kind: 'victory' as const, featured: true },
  { id: 5, year: 2007, kind: 'building' as const, featured: false },
  { id: 6, year: 2023, kind: 'victory' as const, featured: true },
];

describe('extractTimelineYears', () => {
  it('deduplicates years in chronological order and merges flags', () => {
    const stops = extractTimelineYears(SAMPLE_EVENTS);
    expect(stops).toEqual([
      { year: 1933, anchorId: 'year-1933', hasShock: false, hasFeatured: true, firstIndex: 0 },
      { year: 1946, anchorId: 'year-1946', hasShock: false, hasFeatured: false, firstIndex: 1 },
      { year: 1998, anchorId: 'year-1998', hasShock: true, hasFeatured: true, firstIndex: 2 },
      { year: 2007, anchorId: 'year-2007', hasShock: false, hasFeatured: true, firstIndex: 3 },
      { year: 2023, anchorId: 'year-2023', hasShock: false, hasFeatured: true, firstIndex: 5 },
    ]);
  });

  it('marks shock even when another event in the same year is normal', () => {
    const stops = extractTimelineYears([
      { id: 1, year: 2019, kind: 'victory' as const, featured: false },
      { id: 2, year: 2019, kind: 'shock' as const, featured: false },
    ]);
    expect(stops).toEqual([
      { year: 2019, anchorId: 'year-2019', hasShock: true, hasFeatured: false, firstIndex: 0 },
    ]);
  });

  it('returns empty array for empty input', () => {
    expect(extractTimelineYears([])).toEqual([]);
  });
});

describe('computeTimelineRailState', () => {
  const railTop = 800;
  const railHeight = 2000;
  const viewportHeight = 900;
  const itemOffsets = [900, 1300, 1750, 2200, 2650];

  it('clamps progress at minimum floor before rail enters horizon', () => {
    const state = computeTimelineRailState({
      scrollY: 0,
      viewportHeight,
      railTop,
      railHeight,
      itemOffsets,
    });
    expect(state.progress).toBeGreaterThanOrEqual(0.04);
    expect(state.progress).toBeLessThanOrEqual(0.06);
    expect(state.reachedCount).toBe(0);
    expect(state.activeIndex).toBe(-1);
  });

  it('advances smoothly downward and rewinds symmetrically upward', () => {
    const down1 = computeTimelineRailState({
      scrollY: 900,
      viewportHeight,
      railTop,
      railHeight,
      itemOffsets,
    });
    const down2 = computeTimelineRailState({
      scrollY: 1600,
      viewportHeight,
      railTop,
      railHeight,
      itemOffsets,
    });
    const upBack = computeTimelineRailState({
      scrollY: 900,
      viewportHeight,
      railTop,
      railHeight,
      itemOffsets,
    });

    expect(down2.progress).toBeGreaterThan(down1.progress);
    expect(down2.reachedCount).toBeGreaterThan(down1.reachedCount);
    expect(down2.activeIndex).toBeGreaterThan(down1.activeIndex);
    expect(upBack).toEqual(down1);
  });
});

describe('computeTimelineRailState bounds', () => {
  const railTop = 800;
  const railHeight = 2000;
  const viewportHeight = 900;
  const itemOffsets = [900, 1300, 1750, 2200, 2650];

  it('clamps progress to 1 at the bottom of the rail', () => {
    const end = computeTimelineRailState({
      scrollY: 3200,
      viewportHeight,
      railTop,
      railHeight,
      itemOffsets,
    });
    expect(end.progress).toBe(1);
    expect(end.reachedCount).toBe(itemOffsets.length);
    expect(end.activeIndex).toBe(itemOffsets.length - 1);
  });

  it('handles zero rail height safely', () => {
    const state = computeTimelineRailState({
      scrollY: 400,
      viewportHeight: 800,
      railTop: 200,
      railHeight: 0,
      itemOffsets: [],
    });
    expect(state).toEqual({ progress: 1, reachedCount: 0, activeIndex: -1 });
  });
});
