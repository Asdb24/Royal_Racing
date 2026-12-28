import { describe, expect, it } from 'vitest';
import {
  buildOvalRingPath,
  getCourseOverlayGeometry,
  resolveCourseSurfaces,
  standFootprintSegments,
} from './course-geometry';

describe('course-geometry', () => {
  it('builds a closed oval SVG ring path for a given radius', () => {
    const path = buildOvalRingPath(182);
    expect(path).toMatch(/^M330 455H870A182 182 0 0 0 870 91H330A182 182 0 0 0 330 455Z$/);
  });

  it('orders surfaces outer-to-inner when explicit outerToInner order is supplied', () => {
    expect(resolveCourseSurfaces(['dirt', 'turf'], ['dirt', 'turf'])).toEqual(['dirt', 'turf']);
    expect(resolveCourseSurfaces(['turf', 'dirt'], ['dirt', 'turf'])).toEqual(['dirt', 'turf']);
    expect(resolveCourseSurfaces(['dirt', 'turf'], ['turf', 'dirt'])).toEqual(['turf', 'dirt']);
    expect(resolveCourseSurfaces(['dirt', 'turf', 'jump'], ['dirt', 'turf'])).toEqual(['dirt', 'turf', 'jump']);
    expect(resolveCourseSurfaces(['synthetic', 'dirt', 'turf'], ['dirt'])).toEqual(['dirt', 'synthetic', 'turf']);
    expect(resolveCourseSurfaces(['turf', 'dirt'], ['synthetic'])).toEqual(['turf', 'dirt']);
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

  it.each(['left', 'right'] as const)(
    'keeps jump markers well clear of direction arrow and finish line (%s-handed)',
    (direction) => {
      const geo = getCourseOverlayGeometry(direction);
      for (const marker of geo.jumpMarkers) {
        const yOverlap =
          marker.y2 >= geo.arrow.y1 && marker.y1 <= geo.arrow.y2;
        if (yOverlap) {
          const xGap = Math.max(
            geo.arrow.x1 - marker.x,
            marker.x - geo.arrow.x2,
          );
          expect(xGap, `jump marker x=${marker.x} overlaps arrow`).toBeGreaterThanOrEqual(40);
          expect(
            Math.abs(marker.x - geo.finishX),
            `jump marker x=${marker.x} too close to finish line`,
          ).toBeGreaterThanOrEqual(40);
        }
      }
    },
  );
});
