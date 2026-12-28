export const TRACK_WIDTH = 1200;
export const TRACK_HEIGHT = 600;
export const RADIUS = 182;
export const STRAIGHT_LENGTH = 540;
export const CENTER_Y = 273;
export const LEFT_X = 330;
export const RIGHT_X = 870;
export const LAP = 2 * STRAIGHT_LENGTH + 2 * Math.PI * RADIUS;
export const START = 40;
export const FINISH = LAP + 510;
export const HALF_WIDTH = 42;

export type TrackPoint = { x: number; y: number; angle: number; bend: boolean };

export function trackPoint(s: number, offset: number): TrackPoint {
  let a = ((s % LAP) + LAP) % LAP;
  const r = RADIUS + offset;
  if (a < STRAIGHT_LENGTH) {
    return { x: LEFT_X + a, y: CENTER_Y + r, angle: 0, bend: false };
  }
  a -= STRAIGHT_LENGTH;
  if (a < Math.PI * RADIUS) {
    const t = a / RADIUS;
    return {
      x: RIGHT_X + r * Math.sin(t),
      y: CENTER_Y + r * Math.cos(t),
      angle: -t,
      bend: true,
    };
  }
  a -= Math.PI * RADIUS;
  if (a < STRAIGHT_LENGTH) {
    return { x: RIGHT_X - a, y: CENTER_Y - r, angle: -Math.PI, bend: false };
  }
  a -= STRAIGHT_LENGTH;
  const t = a / RADIUS;
  return {
    x: LEFT_X - r * Math.sin(t),
    y: CENTER_Y - r * Math.cos(t),
    angle: -Math.PI - t,
    bend: true,
  };
}
