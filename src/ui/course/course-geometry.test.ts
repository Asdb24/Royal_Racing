import { describe, expect, it } from 'vitest';
import {
  buildOvalRingPath,
  resolveCourseSurfaces,
  standFootprintSegments,
} from './course-geometry';

describe('course-geometry', () => {
  it('builds a closed oval SVG ring path for a given radius', () => {
    const path = buildOvalRingPath(182);
    expect(path).toMatch(/^M330 455H870A182 182 0 0 0 870 91H330A182 182 0 0 0 330 455Z$/);
  });

  it('deduplicates and orders surfaces with turf outermost when both turf and dirt exist', () => {
    expect(resolveCourseSurfaces(['dirt', 'turf'])).toEqual(['turf', 'dirt']);
    expect(resolveCourseSurfaces(['turf', 'turf'])).toEqual(['turf']);
    expect(resolveCourseSurfaces(['synthetic'])).toEqual(['synthetic']);
    expect(resolveCourseSurfaces([])).toEqual(['dirt']);
  });

  it('computes non-overlapping stand footprint segments along the homestretch', () => {
    const segments = standFootprintSegments(['bend', 'main', 'finish', 'standing']);
    expect(segments).toHaveLength(4);
    for (let i = 1; i < segments.length; i += 1) {
      expect(segments[i]!.x).toBeGreaterThanOrEqual(segments[i - 1]!.x + segments[i - 1]!.width);
    }
  });
});
