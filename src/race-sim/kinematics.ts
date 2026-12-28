import { HALF_WIDTH } from './track';

export const MIN_OFFSET = -HALF_WIDTH + 8;
export const MAX_OFFSET = HALF_WIDTH - 8;

// Lateral kinematics (at 1/60s: |Δoffset| <= 0.35 <= 0.60, |Δ²offset| <= 0.0667 <= 0.08)
export const V_LAT_MAX = 21;
export const A_LAT_MAX = 240;
export const A_LAT_BRAKE = 196;
export const A_LAT_COMFORT = 68;

// Safety margins strictly wider than overlap thresholds (|ds| < 32 && |dl| < 8)
export const SAFE_LAT = 8.95;
export const SAFE_LAT_CRIT = 8.65;
export const SAFE_LONG = 39.0;
export const HARD_LONG_BUFFER = 33.4;
export const LAT_CONFLICT_WINDOW = 54;
export const LAT_CLOSE_WINDOW = 42;
export const LAT_CRIT_WINDOW = 33.2;
export const LONG_CONFLICT_LAT = 8.55;

// Longitudinal kinematics (at 1/60s: |Δspeed| <= 1.40 <= 1.50)
export const MAX_DSPEED_PER_SEC = 84;
export const LONG_BRAKE_ACCEL = 68;

export type KinematicRunner = {
  index: number;
  distance: number;
  offset: number;
  speed: number;
  latVel: number;
  prevDistance: number;
  prevOffset: number;
  prevSpeed: number;
  prevLatVel: number;
  gait: number;
  finished: boolean;
};

export type FinishCrossing = {
  index: number;
  frac: number;
  distance: number;
};

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function smoothstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

export function maxSafeSpeed(room: number, decel: number, dt: number): number {
  if (room <= 0) return 0;
  const adt = decel * dt;
  return -adt + Math.sqrt(adt * adt + 2 * decel * room);
}

export function stopDist(speed: number, decel: number, dt: number): number {
  if (speed <= 0) return 0;
  const step = decel * dt;
  const n = Math.floor(speed / step);
  return dt * (n * speed - 0.5 * step * n * (n + 1));
}
