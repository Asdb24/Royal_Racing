import type { GeoRing } from './map-geometry-data';

export interface ProjectedPoint {
  x: number;
  y: number;
  inset?: 'alaska' | 'hawaii' | 'puerto-rico';
}

export interface MapMarkerInput {
  slug: string;
  x: number;
  y: number;
  radius: number;
}

export interface PositionedMapMarker extends MapMarkerInput {
  anchorX: number;
  anchorY: number;
}

export interface MapBounds {
  width: number;
  height: number;
  padding: number;
}

export const JAPAN_MAP_SIZE = { width: 460, height: 460 } as const;
export const US_MAP_SIZE = { width: 640, height: 420 } as const;
export const US_CONTIGUOUS_MAP_HEIGHT = 315;

export interface ActiveUsInsets {
  alaska: boolean;
  hawaii: boolean;
  puertoRico: boolean;
}

export const US_INSET_BOXES = {
  alaska: { x: 18, y: 292, width: 152, height: 112 },
  hawaii: { x: 182, y: 318, width: 120, height: 86 },
  puertoRico: { x: 506, y: 342, width: 114, height: 62 },
} as const;

const DEG_TO_RAD = Math.PI / 180;

function rawMercator(lat: number, lng: number): { mx: number; my: number } {
  const clampedLat = Math.max(-80, Math.min(80, lat));
  const radLat = clampedLat * DEG_TO_RAD;
  const mx = lng * DEG_TO_RAD;
  const my = Math.log(Math.tan(Math.PI / 4 + radLat / 2));
  return { mx, my };
}

export function projectJapanMercator(lat: number, lng: number): ProjectedPoint | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < 23 || lat > 47 || lng < 126 || lng > 147) return null;

  const min = rawMercator(25.0, 127.0);
  const max = rawMercator(46.0, 146.5);
  const pt = rawMercator(lat, lng);

  const usableW = JAPAN_MAP_SIZE.width - 48;
  const usableH = JAPAN_MAP_SIZE.height - 48;
  const scale = Math.min(usableW / (max.mx - min.mx), usableH / (max.my - min.my));
  const offsetX = (JAPAN_MAP_SIZE.width - (max.mx - min.mx) * scale) / 2;
  const offsetY = (JAPAN_MAP_SIZE.height - (max.my - min.my) * scale) / 2;

  return {
    x: round1(offsetX + (pt.mx - min.mx) * scale),
    y: round1(offsetY + (max.my - pt.my) * scale),
  };
}

// Albers equal-area conic parameters matching d3.geoAlbersUsa for the Lower 48.
const PHI1 = 29.5 * DEG_TO_RAD;
const PHI2 = 45.5 * DEG_TO_RAD;
const PHI0 = 38.7 * DEG_TO_RAD;
const LAMBDA0 = -96.0 * DEG_TO_RAD;
const ALBERS_N = 0.5 * (Math.sin(PHI1) + Math.sin(PHI2));
const ALBERS_C = Math.cos(PHI1) ** 2 + 2 * ALBERS_N * Math.sin(PHI1);
const ALBERS_RHO0 = Math.sqrt(Math.max(0, ALBERS_C - 2 * ALBERS_N * Math.sin(PHI0))) / ALBERS_N;

function rawAlbers(lat: number, lng: number): { ax: number; ay: number } {
  const phi = lat * DEG_TO_RAD;
  const theta = ALBERS_N * (lng * DEG_TO_RAD - LAMBDA0);
  const rho = Math.sqrt(Math.max(0, ALBERS_C - 2 * ALBERS_N * Math.sin(phi))) / ALBERS_N;
  return {
    ax: rho * Math.sin(theta),
    ay: ALBERS_RHO0 - rho * Math.cos(theta),
  };
}

function projectIntoBox(
  lat: number,
  lng: number,
  latRange: readonly [number, number],
  lngRange: readonly [number, number],
  box: { x: number; y: number; width: number; height: number },
  inset: 'alaska' | 'hawaii' | 'puerto-rico',
): ProjectedPoint {
  const nx = Math.max(0, Math.min(1, (lng - lngRange[0]) / (lngRange[1] - lngRange[0])));
  const ny = Math.max(0, Math.min(1, (latRange[1] - lat) / (latRange[1] - latRange[0])));
  return {
    x: round1(box.x + 8 + nx * (box.width - 16)),
    y: round1(box.y + 8 + ny * (box.height - 16)),
    inset,
  };
}

export function projectUsAlbers(lat: number, lng: number): ProjectedPoint | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  // Alaska inset
  if (lat >= 51 && lat <= 72 && lng >= -172 && lng <= -129) {
    return projectIntoBox(lat, lng, [54, 72], [-169, -130], US_INSET_BOXES.alaska, 'alaska');
  }
  // Hawaii inset
  if (lat >= 18 && lat <= 23 && lng >= -161 && lng <= -154) {
    return projectIntoBox(lat, lng, [18.5, 22.6], [-160.2, -154.5], US_INSET_BOXES.hawaii, 'hawaii');
  }
  // Puerto Rico inset
  if (lat >= 17.5 && lat <= 19.0 && lng >= -68.0 && lng <= -65.0) {
    return projectIntoBox(
      lat,
      lng,
      [17.85, 18.6],
      [-67.4, -65.45],
      US_INSET_BOXES.puertoRico,
      'puerto-rico',
    );
  }
  // Lower 48 bounds check
  if (lat < 24 || lat > 50 || lng < -126 || lng > -66) {
    return null;
  }

  const pt = rawAlbers(lat, lng);
  const scale = 720;
  return {
    x: round1(US_MAP_SIZE.width / 2 + pt.ax * scale),
    y: round1(162 - pt.ay * scale),
  };
}

export function detectActiveUsInsets(
  venues: readonly { lat: number; lng: number }[],
): ActiveUsInsets {
  const active: ActiveUsInsets = { alaska: false, hawaii: false, puertoRico: false };
  for (const venue of venues) {
    const pt = projectUsAlbers(venue.lat, venue.lng);
    if (pt?.inset === 'alaska') active.alaska = true;
    if (pt?.inset === 'hawaii') active.hawaii = true;
    if (pt?.inset === 'puerto-rico') active.puertoRico = true;
  }
  return active;
}

export function buildSvgPathFromRings(
  rings: readonly GeoRing[],
  project: (lat: number, lng: number) => ProjectedPoint | null,
): string {
  const parts: string[] = [];
  for (const ring of rings) {
    const coords: string[] = [];
    for (const [lng, lat] of ring) {
      const pt = project(lat, lng);
      if (pt) coords.push(`${pt.x},${pt.y}`);
    }
    if (coords.length >= 3) {
      parts.push(`M${coords.join('L')}Z`);
    }
  }
  return parts.join(' ');
}

export function markerRadiusForCount(count: number): number {
  if (!Number.isFinite(count) || count <= 0) return 0;
  const radius = 5 + Math.sqrt(count) * 1.45;
  return round1(Math.min(17, Math.max(5.5, radius)));
}

export function resolveMarkerCollisions(
  markers: readonly MapMarkerInput[],
  bounds: MapBounds,
): PositionedMapMarker[] {
  const positioned: PositionedMapMarker[] = markers
    .filter((m) => Number.isFinite(m.x) && Number.isFinite(m.y) && Number.isFinite(m.radius) && m.radius >= 0)
    .map((m) => ({
      ...m,
      anchorX: m.x,
      anchorY: m.y,
    }));

  const minPad = bounds.padding;
  for (let iter = 0; iter < 18; iter += 1) {
    for (let i = 0; i < positioned.length; i += 1) {
      for (let j = i + 1; j < positioned.length; j += 1) {
        const a = positioned[i]!;
        const b = positioned[j]!;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.hypot(dx, dy);
        const minDist = a.radius + b.radius + 3;
        if (dist >= minDist) continue;
        if (dist < 0.01) {
          const angle = ((i + j) % 8) * (Math.PI / 4);
          dx = Math.cos(angle);
          dy = Math.sin(angle);
          dist = 1;
        }
        const push = (minDist - dist) / 2;
        const nx = dx / dist;
        const ny = dy / dist;
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
      }
    }
    for (const item of positioned) {
      item.x = Math.max(minPad + item.radius, Math.min(bounds.width - minPad - item.radius, item.x));
      item.y = Math.max(minPad + item.radius, Math.min(bounds.height - minPad - item.radius, item.y));
    }
  }

  return positioned.map((item) => ({
    ...item,
    x: round1(item.x),
    y: round1(item.y),
  }));
}

export function computeMarkerHitRadii(
  markers: readonly PositionedMapMarker[],
  maxHitRadius: number,
): number[] {
  const radii = markers.map((marker, i) => {
    let nearestDist = Number.POSITIVE_INFINITY;
    for (let j = 0; j < markers.length; j += 1) {
      if (i === j) continue;
      const other = markers[j]!;
      const dist = Math.hypot(other.x - marker.x, other.y - marker.y);
      if (dist < nearestDist) nearestDist = dist;
    }
    const capped = Math.min(maxHitRadius, Math.max(0, nearestDist / 2 - 0.5));
    return Math.floor(Math.max(0, Math.min(maxHitRadius, Math.max(marker.radius, capped))) * 10) / 10;
  });

  // Guarantee zero pairwise overlap even when unequal marker radii sit close together.
  for (let i = 0; i < markers.length; i += 1) {
    for (let j = i + 1; j < markers.length; j += 1) {
      const dist = Math.hypot(markers[j]!.x - markers[i]!.x, markers[j]!.y - markers[i]!.y);
      const maxSum = Math.max(0, dist - 0.6);
      const sum = radii[i]! + radii[j]!;
      if (sum <= maxSum) continue;
      const half = Math.floor((maxSum / 2) * 10) / 10;
      const slackI = Math.max(0, radii[i]! - markers[i]!.radius);
      const slackJ = Math.max(0, radii[j]! - markers[j]!.radius);
      const excess = sum - maxSum;
      if (slackI + slackJ >= excess) {
        const takeI = slackI > 0 ? Math.min(slackI, excess) : 0;
        const takeJ = excess - takeI;
        radii[i] = Math.floor((radii[i]! - takeI) * 10) / 10;
        radii[j] = Math.floor((radii[j]! - takeJ) * 10) / 10;
      } else {
        radii[i] = Math.min(radii[i]!, half);
        radii[j] = Math.min(radii[j]!, half);
      }
    }
  }
  return radii;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
