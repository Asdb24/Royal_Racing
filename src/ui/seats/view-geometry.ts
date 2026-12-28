import { SEAT_ROWS, SEATS_PER_ROW, rowIndex } from './geometry';
import type { StandCode, TrackDirection, TrackSurface } from './types';

export const VIEW_WIDTH = 320;
export const VIEW_HEIGHT = 210;
const FOCAL_LENGTH = 235;
const HORIZON_Y = 58;
const TRACK_BAND_DEPTH = 24;
const INFIELD_DEPTH = 120;
const FAR_DEPTH = 900;

export const SURFACE_COLORS: Record<TrackSurface, string> = {
  dirt: '#E3D3BD',
  turf: '#C6DBBD',
};

const STAND_BASE_SCALE: Record<StandCode, number> = {
  bend: 0.42,
  main: 0.72,
  finish: 0.96,
  standing: 1,
};

const STAND_FINISH_BIAS: Record<StandCode, number> = {
  bend: 0.34,
  main: 0.14,
  finish: -0.02,
  standing: 0.04,
};

const HORSE_SILKS: readonly [string, string, string][] = [
  ['#D7263D', '#FFFFFF', '#8A4320'],
  ['#FFFFFF', '#0D3323', '#5B321C'],
  ['#1B3FD6', '#FFFFFF', '#7A4526'],
  ['#FFD23F', '#0D3323', '#2E1D14'],
  ['#0C7A4D', '#FFFFFF', '#8F8478'],
];

export interface SeatViewMetrics {
  finishX: number;
  trackY: number;
  scale: number;
  distanceM: number;
  heightM: number;
  cameraX: number;
  rowDepth: number;
  standingFactor: number;
  roofDrop: number;
}

export interface ProjectedHorse {
  x: number;
  y: number;
  scale: number;
  silkPrimary: string;
  silkCap: string;
  coat: string;
}

export interface ProjectedRail {
  topY: number;
  strokeWidth: number;
  postWidth: number;
  posts: readonly { x: number; y1: number; y2: number }[];
}

export interface ProjectedRoof {
  bottomY: number;
  fasciaHeight: number;
  beams: readonly { xTop: number; xBottom: number }[];
}

export interface ProjectedSeatTier {
  deckY: number;
  deckHeight: number;
  seatTopY: number;
  seatHeight: number;
  seatWidth: number;
  seatGap: number;
  offsetX: number;
  shade: string;
}

export interface ViewForeground {
  kind: 'standing' | 'front-rail' | 'tiers';
  parapetTopY: number;
  tiers: readonly ProjectedSeatTier[];
}

export interface ViewProjection {
  trackColor: string;
  farInfieldTopY: number;
  farInfieldBottomY: number;
  nearInfieldBottomY: number;
  trackBottomY: number;
  apronBottomY: number;
  rails: readonly [ProjectedRail, ProjectedRail];
  horses: readonly ProjectedHorse[];
  finishPost: { x: number; topY: number; bottomY: number; railY: number; globeY: number };
  roof: ProjectedRoof | null;
  foreground: ViewForeground;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.max(0, Math.min(1, value));
}

function projectPoint(worldX: number, depth: number, worldY: number, cameraX: number, heightM: number): [number, number] {
  const safeDepth = Math.max(1, depth);
  return [
    VIEW_WIDTH / 2 + (FOCAL_LENGTH * (worldX - cameraX)) / safeDepth,
    HORIZON_Y + (FOCAL_LENGTH * (heightM - worldY)) / safeDepth,
  ];
}

export function seatView(
  stand: StandCode,
  row: string,
  number: number,
  direction: TrackDirection,
  covered?: boolean,
): SeatViewMetrics {
  const safeNum = Number.isFinite(number) ? Math.max(1, Math.min(SEATS_PER_ROW, number)) : 10.5;
  const seatOffset = safeNum - (SEATS_PER_ROW + 1) / 2;
  const isStanding = stand === 'standing';
  const rawRowIdx = rowIndex(row);
  const clampedRow = rawRowIdx < 0 ? 4 : Math.min(SEAT_ROWS.length - 1, rawRowIdx);
  const heightM = isStanding ? 1.6 : 2 + clampedRow * 0.72;
  const distanceM = isStanding ? 3.2 : 8 + clampedRow * 1.6;
  const [, rawTrackY] = projectPoint(0, distanceM + TRACK_BAND_DEPTH / 2, 0, 0, heightM);
  const finishBias = STAND_FINISH_BIAS[stand];
  const directedOffset = (direction === 'right' ? -finishBias : finishBias) + seatOffset * 0.015;
  const isCovered = isStanding ? false : (covered ?? (stand === 'main' || stand === 'finish'));
  return {
    finishX: clamp01(0.5 + directedOffset),
    trackY: clamp01(rawTrackY / VIEW_HEIGHT),
    scale: clamp01((STAND_BASE_SCALE[stand] ?? 0.72) * (isStanding ? 1 : 1 - clampedRow * 0.02)),
    distanceM,
    heightM,
    cameraX: (direction === 'right' ? -1 : 1) * seatOffset * 0.9,
    rowDepth: isStanding ? 0 : clampedRow,
    standingFactor: isStanding ? 1 : 0,
    roofDrop: isCovered ? 14 + clampedRow * 3.75 : 0,
  };
}

export function lerpSeatView(a: SeatViewMetrics, b: SeatViewMetrics, t: number): SeatViewMetrics {
  const lerp = (x: number, y: number) => x + (y - x) * t;
  return {
    finishX: lerp(a.finishX, b.finishX),
    trackY: lerp(a.trackY, b.trackY),
    scale: lerp(a.scale, b.scale),
    distanceM: lerp(a.distanceM, b.distanceM),
    heightM: lerp(a.heightM, b.heightM),
    cameraX: lerp(a.cameraX, b.cameraX),
    rowDepth: lerp(a.rowDepth, b.rowDepth),
    standingFactor: lerp(a.standingFactor, b.standingFactor),
    roofDrop: lerp(a.roofDrop, b.roofDrop),
  };
}

export function isSameSeatView(a: SeatViewMetrics, b: SeatViewMetrics): boolean {
  return (
    Math.abs(a.finishX - b.finishX) < 0.0005 &&
    Math.abs(a.trackY - b.trackY) < 0.0005 &&
    Math.abs(a.cameraX - b.cameraX) < 0.01 &&
    Math.abs(a.heightM - b.heightM) < 0.01 &&
    Math.abs(a.distanceM - b.distanceM) < 0.01 &&
    Math.abs(a.rowDepth - b.rowDepth) < 0.01 &&
    Math.abs(a.standingFactor - b.standingFactor) < 0.01 &&
    Math.abs(a.roofDrop - b.roofDrop) < 0.05
  );
}

function buildRail(depth: number, cameraX: number, heightM: number): ProjectedRail {
  const [, topY] = projectPoint(0, depth, 1.1, cameraX, heightM);
  const posts: { x: number; y1: number; y2: number }[] = [];
  for (let worldX = -90; worldX <= 90; worldX += 4) {
    const [x, y1] = projectPoint(worldX, depth, 0, cameraX, heightM);
    const [, y2] = projectPoint(worldX, depth, 1.1, cameraX, heightM);
    if (x > -5 && x < VIEW_WIDTH + 5) posts.push({ x, y1, y2 });
  }
  return { topY, strokeWidth: 26 / Math.max(4, depth), postWidth: 17 / Math.max(4, depth), posts };
}

function buildRoof(roofDrop: number, cameraX: number): ProjectedRoof | null {
  if (roofDrop <= 1) return null;
  const vanishX = VIEW_WIDTH / 2 - cameraX * 2;
  const beams = [-140, -70, 0, 70, 140].map((dx) => ({
    xTop: vanishX + dx * 1.45,
    xBottom: vanishX + dx * 0.9,
  }));
  return { bottomY: Math.min(54, roofDrop), fasciaHeight: 5.5, beams };
}

function buildForeground(apronBottomY: number, rowDepth: number, standingFactor: number, cameraX: number): ViewForeground {
  if (standingFactor > 0.5) return { kind: 'standing', parapetTopY: VIEW_HEIGHT, tiers: [] };
  if (rowDepth < 0.5) return { kind: 'front-rail', parapetTopY: Math.max(apronBottomY + 14, 168), tiers: [] };
  const tierCount = Math.min(5, Math.max(1, Math.round(rowDepth * 0.65)));
  const span = Math.max(24, VIEW_HEIGHT - apronBottomY);
  const shades = ['#C9D2C8', '#B8C4B8', '#A5B4A7', '#8EA192', '#738979'];
  const tiers: ProjectedSeatTier[] = [];
  let cursorY = apronBottomY;
  const weightSum = (tierCount * (tierCount + 1)) / 2;
  for (let i = 0; i < tierCount; i += 1) {
    const deckHeight = (span * (i + 1)) / weightSum;
    const seatHeight = Math.max(5, deckHeight * 0.56);
    const seatWidth = 11 + i * 3.6;
    const seatGap = 3.2 + i * 1.1;
    tiers.push({
      deckY: cursorY,
      deckHeight,
      seatTopY: cursorY + deckHeight - seatHeight - 1,
      seatHeight,
      seatWidth,
      seatGap,
      offsetX: ((-cameraX * (1.2 + i * 0.4)) % (seatWidth + seatGap)),
      shade: shades[Math.min(shades.length - 1, i)] ?? '#8EA192',
    });
    cursorY += deckHeight;
  }
  return { kind: 'tiers', parapetTopY: apronBottomY, tiers };
}

export function buildViewProjection(
  metrics: SeatViewMetrics,
  surface: TrackSurface,
  direction: TrackDirection,
): ViewProjection {
  const { distanceM, heightM, cameraX, finishX, rowDepth, standingFactor, roofDrop } = metrics;
  const farDepth = distanceM + TRACK_BAND_DEPTH;
  const [, farInfieldTopY] = projectPoint(0, FAR_DEPTH, 0, cameraX, heightM);
  const [, farInfieldBottomY] = projectPoint(0, INFIELD_DEPTH, 0, cameraX, heightM);
  const [, nearInfieldBottomY] = projectPoint(0, farDepth, 0, cameraX, heightM);
  const [, trackBottomY] = projectPoint(0, distanceM, 0, cameraX, heightM);
  const apronDepth = standingFactor > 0.5 ? 36 : Math.max(10, 26 - rowDepth * 1.8);
  const apronBottomY = Math.min(VIEW_HEIGHT, trackBottomY + apronDepth);
  const dirSign = direction === 'right' ? -1 : 1;
  const horses: ProjectedHorse[] = HORSE_SILKS.map((silk, i) => {
    const depth = distanceM + 20 - i * 3.4;
    const worldX = cameraX + (-7 + i * 3.1 + (i % 2) * 1.2) * dirSign * (0.65 + metrics.scale * 0.35);
    const [x, y] = projectPoint(worldX, depth, 0, cameraX, heightM);
    return {
      x,
      y,
      scale: (FOCAL_LENGTH / Math.max(4, depth)) * 0.62 * dirSign,
      silkPrimary: silk[0],
      silkCap: silk[1] === '#FFFFFF' ? silk[0] : silk[1],
      coat: silk[2],
    };
  });
  const [, railY] = projectPoint(0, farDepth, 0, cameraX, heightM);
  const [, topY] = projectPoint(0, farDepth, 6, cameraX, heightM);
  return {
    trackColor: SURFACE_COLORS[surface],
    farInfieldTopY,
    farInfieldBottomY,
    nearInfieldBottomY,
    trackBottomY,
    apronBottomY,
    rails: [buildRail(farDepth, cameraX, heightM), buildRail(distanceM, cameraX, heightM)],
    horses,
    finishPost: { x: finishX * VIEW_WIDTH, topY, bottomY: trackBottomY, railY, globeY: topY - 4 },
    roof: buildRoof(roofDrop, cameraX),
    foreground: buildForeground(apronBottomY, rowDepth, standingFactor, cameraX),
  };
}
