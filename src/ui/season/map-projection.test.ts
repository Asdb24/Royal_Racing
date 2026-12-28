import { describe, expect, it } from 'vitest';
import {
  buildSvgPathFromRings,
  computeMarkerHitRadii,
  detectActiveUsInsets,
  JAPAN_MAP_SIZE,
  markerRadiusForCount,
  projectJapanMercator,
  projectUsAlbers,
  resolveMarkerCollisions,
  US_MAP_SIZE,
} from './map-projection';
import {
  JAPAN_ISLAND_RINGS,
  US_ALASKA_RINGS,
  US_CONTIGUOUS_RING,
  US_HAWAII_RINGS,
  US_PUERTO_RICO_RINGS,
} from './map-geometry-data';

describe('map-projection', () => {
  it('projects Japan venues north-to-south and west-to-east inside viewBox', () => {
    const sapporo = projectJapanMercator(43.077, 141.326);
    const tokyo = projectJapanMercator(35.663, 139.484);
    const saga = projectJapanMercator(33.321, 130.431);
    expect(sapporo).not.toBeNull();
    expect(tokyo).not.toBeNull();
    expect(saga).not.toBeNull();
    expect(sapporo!.y).toBeLessThan(tokyo!.y);
    expect(tokyo!.y).toBeLessThan(saga!.y);
    expect(saga!.x).toBeLessThan(tokyo!.x);
    expect(tokyo!.x).toBeLessThan(sapporo!.x);
    expect(buildSvgPathFromRings(JAPAN_ISLAND_RINGS, projectJapanMercator)).toContain('M');
    expect(projectJapanMercator(Number.NaN, 139)).toBeNull();
    expect(projectJapanMercator(40, -100)).toBeNull();
  });

  it('projects US Lower 48, Alaska, Hawaii, and Puerto Rico cleanly without overlap or NaN', () => {
    const ny = projectUsAlbers(40.71, -73.72);
    const la = projectUsAlbers(34.14, -118.04);
    const ky = projectUsAlbers(38.2, -85.77);
    const fl = projectUsAlbers(25.98, -80.14);
    const mn = projectUsAlbers(49.0, -95.1);
    const alaska = projectUsAlbers(61.2, -149.9);
    const hawaii = projectUsAlbers(21.3, -157.8);
    const puertoRico = projectUsAlbers(18.4, -66.1);

    for (const pt of [ny, la, ky, fl, mn, alaska, hawaii, puertoRico]) {
      expect(pt).not.toBeNull();
      expect(Number.isFinite(pt!.x)).toBe(true);
      expect(Number.isFinite(pt!.y)).toBe(true);
      expect(pt!.x).toBeGreaterThanOrEqual(0);
      expect(pt!.x).toBeLessThanOrEqual(US_MAP_SIZE.width);
      expect(pt!.y).toBeGreaterThanOrEqual(0);
      expect(pt!.y).toBeLessThanOrEqual(US_MAP_SIZE.height);
    }

    expect(la!.x).toBeLessThan(ky!.x);
    expect(ky!.x).toBeLessThan(ny!.x);
    expect(mn!.y).toBeLessThan(fl!.y);
    expect(alaska!.inset).toBe('alaska');
    expect(hawaii!.inset).toBe('hawaii');
    expect(puertoRico!.inset).toBe('puerto-rico');
    expect(buildSvgPathFromRings(US_CONTIGUOUS_RING, projectUsAlbers)).toContain('M');
    expect(buildSvgPathFromRings(US_ALASKA_RINGS, projectUsAlbers)).toContain('M');
    expect(buildSvgPathFromRings(US_HAWAII_RINGS, projectUsAlbers)).toContain('M');
    expect(buildSvgPathFromRings(US_PUERTO_RICO_RINGS, projectUsAlbers)).toContain('M');
  });
});

describe('US inset detection', () => {
  it('detects active US insets only when venues actually exist in those territories', () => {
    expect(detectActiveUsInsets([{ lat: 38.2, lng: -85.77 }, { lat: 34.14, lng: -118.04 }])).toEqual({
      alaska: false,
      hawaii: false,
      puertoRico: false,
    });
    expect(detectActiveUsInsets([{ lat: 61.2, lng: -149.9 }])).toEqual({
      alaska: true,
      hawaii: false,
      puertoRico: false,
    });
    expect(detectActiveUsInsets([{ lat: 21.3, lng: -157.8 }, { lat: 18.4, lng: -66.1 }])).toEqual({
      alaska: false,
      hawaii: true,
      puertoRico: true,
    });
  });
});

describe('map marker sizing and collision avoidance', () => {
  it('scales marker radius monotonically with race count and ignores NaN', () => {
    expect(markerRadiusForCount(0)).toBe(0);
    expect(markerRadiusForCount(Number.NaN)).toBe(0);
    expect(markerRadiusForCount(Number.POSITIVE_INFINITY)).toBe(0);
    expect(markerRadiusForCount(1)).toBeGreaterThan(4);
    expect(markerRadiusForCount(10)).toBeGreaterThan(markerRadiusForCount(1));
    expect(markerRadiusForCount(60)).toBeGreaterThan(markerRadiusForCount(10));
    expect(markerRadiusForCount(500)).toBeLessThanOrEqual(17);
  });

  it('filters out NaN markers so neighboring valid markers stay intact', () => {
    const resolved = resolveMarkerCollisions(
      [
        { slug: 'bad', x: Number.NaN, y: 100, radius: 10 },
        { slug: 'ok', x: 100, y: 100, radius: 8 },
      ],
      { width: US_MAP_SIZE.width, height: US_MAP_SIZE.height, padding: 12 },
    );
    expect(resolved).toHaveLength(1);
    expect(resolved[0]?.slug).toBe('ok');
    expect(Number.isFinite(resolved[0]?.x)).toBe(true);
    expect(Number.isFinite(resolved[0]?.y)).toBe(true);
  });

  it('separates colliding Kanto venue markers within map bounds', () => {
    const resolved = resolveMarkerCollisions(
      [
        { slug: 'tokyo', x: 300, y: 240, radius: 10 },
        { slug: 'nakayama', x: 304, y: 240, radius: 10 },
        { slug: 'funabashi', x: 305, y: 241, radius: 7 },
        { slug: 'oi', x: 302, y: 242, radius: 8 },
        { slug: 'kawasaki', x: 301, y: 243, radius: 7 },
      ],
      { width: JAPAN_MAP_SIZE.width, height: JAPAN_MAP_SIZE.height, padding: 12 },
    );

    for (let i = 0; i < resolved.length; i += 1) {
      for (let j = i + 1; j < resolved.length; j += 1) {
        const a = resolved[i]!;
        const b = resolved[j]!;
        const dist = Math.hypot(b.x - a.x, b.y - a.y);
        expect(dist, `${a.slug} vs ${b.slug}`).toBeGreaterThanOrEqual(a.radius + b.radius + 1);
      }
    }
  });
});

describe('map marker hit radii (H7)', () => {
  it('expands isolated hit radii to maxHitRadius without pairwise overlap in clusters (H7)', () => {
    const markers = [
      { slug: 'isolated', x: 50, y: 50, anchorX: 50, anchorY: 50, radius: 6 },
      { slug: 'tokyo', x: 300, y: 240, anchorX: 300, anchorY: 240, radius: 10 },
      { slug: 'nakayama', x: 324, y: 240, anchorX: 324, anchorY: 240, radius: 10 },
      { slug: 'oi', x: 312, y: 262, anchorX: 312, anchorY: 262, radius: 8 },
    ];
    const hitRadii = computeMarkerHitRadii(markers, 22);
    expect(hitRadii).toHaveLength(markers.length);
    expect(hitRadii[0]).toBe(22);

    for (let i = 0; i < markers.length; i += 1) {
      expect(hitRadii[i]).toBeGreaterThanOrEqual(markers[i]!.radius);
      for (let j = i + 1; j < markers.length; j += 1) {
        const dist = Math.hypot(markers[j]!.x - markers[i]!.x, markers[j]!.y - markers[i]!.y);
        expect(
          hitRadii[i]! + hitRadii[j]!,
          `${markers[i]!.slug} vs ${markers[j]!.slug}`,
        ).toBeLessThan(dist);
      }
    }
  });

  it('prevents hit-circle overlap even when unequal radii sit closer than 2 * maxRadius + 1', () => {
    const markers = [
      { slug: 'large', x: 100, y: 100, anchorX: 100, anchorY: 100, radius: 17 },
      { slug: 'small', x: 127.9, y: 100, anchorX: 127.9, anchorY: 100, radius: 6 },
    ];
    const hitRadii = computeMarkerHitRadii(markers, 28);
    expect(hitRadii[0]! + hitRadii[1]!).toBeLessThanOrEqual(27.9 - 0.5);
  });
});
