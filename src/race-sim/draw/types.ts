import type { RaceCountry, RaceSurface } from '../palette';

export type DrawSilkPattern = 'chevron' | 'hoop' | 'diamond' | 'spot';

export interface DrawRunnerVisual {
  coat: string;
  silkPattern: DrawSilkPattern;
  silkColorA: string;
  silkColorB: string;
  number: number;
}

export interface DrawFrameOptions {
  surface: RaceSurface;
  country: RaceCountry;
  mirrored: boolean;
  runners: readonly DrawRunnerVisual[];
  highContrast?: boolean;
  introGateLoad?: number;
  compactBadges?: boolean;
  motionScale?: number;
}

export interface DrawWorkspace {
  capacity: number;
  orderBuf: Int32Array;
  x: Float64Array;
  y: Float64Array;
  angle: Float64Array;
  dist: Float64Array;
  off: Float64Array;
  bend: Uint8Array;
  speed: Float64Array;
  badgeAx: Float64Array;
  badgeAy: Float64Array;
  badgeX: Float64Array;
  badgeY: Float64Array;
  badgeFx: Float64Array;
  badgeFy: Float64Array;
  badgeW: number;
  badgeH: number;
}

export const VIEWBOX_X = 92;
export const VIEWBOX_Y = 24;
export const VIEWBOX_WIDTH = 1016;
export const VIEWBOX_HEIGHT = 488;

export function createDrawWorkspace(capacity: number): DrawWorkspace {
  return {
    capacity,
    orderBuf: new Int32Array(capacity),
    x: new Float64Array(capacity),
    y: new Float64Array(capacity),
    angle: new Float64Array(capacity),
    dist: new Float64Array(capacity),
    off: new Float64Array(capacity),
    bend: new Uint8Array(capacity),
    speed: new Float64Array(capacity),
    badgeAx: new Float64Array(capacity),
    badgeAy: new Float64Array(capacity),
    badgeX: new Float64Array(capacity),
    badgeY: new Float64Array(capacity),
    badgeFx: new Float64Array(capacity),
    badgeFy: new Float64Array(capacity),
    badgeW: 10.6,
    badgeH: 9.4,
  };
}

export function resolveCanvasSize(
  cssWidth: number,
  cssHeight: number,
  rawDpr: number,
): { width: number; height: number; dpr: number } {
  const safeDpr = Number.isFinite(rawDpr) && rawDpr > 0 ? rawDpr : 1;
  const dpr = Math.min(2, Math.max(1, safeDpr));
  return {
    width: Math.max(1, Math.round(cssWidth * dpr)),
    height: Math.max(1, Math.round(cssHeight * dpr)),
    dpr,
  };
}
