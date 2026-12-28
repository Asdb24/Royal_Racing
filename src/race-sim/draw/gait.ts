import {
  FINISH,
  LAP,
  RADIUS,
  START,
  STRAIGHT_LENGTH,
  TRACK_WIDTH,
  trackPoint,
  type TrackPoint,
} from '../track';

const STRIDE_RAD_PER_UNIT = 0.165;
const BEND_BLEND_LEN = 55;
const BEND_ARC_LEN = Math.PI * RADIUS;
const SPRINT_START = FINISH - 620;
const SPRINT_FULL = FINISH - 180;
const EASE_START = FINISH + 40;
const EASE_END = FINISH + 140;

export interface FourBeatLegs {
  hindLeft: number;
  hindRight: number;
  foreLeft: number;
  foreRight: number;
}

function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function smooth01(value: number): number {
  const t = clamp01(value);
  return t * t * (3 - 2 * t);
}

export function computeStridePhase(distance: number, phaseOffset: number): number {
  return (distance - START) * STRIDE_RAD_PER_UNIT + phaseOffset;
}

export function computeFourBeatLegs(stridePhase: number, speedFactor: number): FourBeatLegs {
  const s = clamp01(speedFactor);
  return {
    hindLeft: Math.sin(stridePhase) * s,
    hindRight: Math.sin(stridePhase + 0.55) * s,
    foreLeft: Math.sin(stridePhase + Math.PI) * s,
    foreRight: Math.sin(stridePhase + Math.PI + 0.62) * s,
  };
}

export function computeHeadNod(stridePhase: number, speedFactor: number): number {
  return -Math.sin(stridePhase) * clamp01(speedFactor);
}

export function computeSprintCrouch(distance: number, finished: boolean): number {
  if (distance < SPRINT_START) return 0;
  if (!finished && distance < SPRINT_FULL) {
    return smooth01((distance - SPRINT_START) / (SPRINT_FULL - SPRINT_START));
  }
  if (distance <= EASE_START) return 1;
  if (distance >= EASE_END) return 0;
  return 1 - smooth01((distance - EASE_START) / (EASE_END - EASE_START));
}

function bendWindowWeight(lapPos: number, start: number, end: number): number {
  let distInto = lapPos - (start - BEND_BLEND_LEN);
  if (distInto < -LAP / 2) distInto += LAP;
  if (distInto > LAP / 2) distInto -= LAP;
  const totalSpan = end - start + BEND_BLEND_LEN * 2;
  if (distInto <= 0 || distInto >= totalSpan) return 0;
  if (distInto < BEND_BLEND_LEN) return smooth01(distInto / BEND_BLEND_LEN);
  const afterEnd = distInto - (end - start + BEND_BLEND_LEN);
  if (afterEnd > 0) return 1 - smooth01(afterEnd / BEND_BLEND_LEN);
  return 1;
}

export function computeBendBank(
  distance: number,
  mirrored: boolean,
  speedFactor: number,
): number {
  const lapPos = ((distance % LAP) + LAP) % LAP;
  const b1 = bendWindowWeight(lapPos, STRAIGHT_LENGTH, STRAIGHT_LENGTH + BEND_ARC_LEN);
  const b2Start = STRAIGHT_LENGTH * 2 + BEND_ARC_LEN;
  const b2 = bendWindowWeight(lapPos, b2Start, LAP);
  const weight = Math.max(b1, b2);
  if (weight === 0) return 0;
  const dirSign = mirrored ? 1 : -1;
  return dirSign * weight * clamp01(speedFactor);
}

export function projectTrackPoint(
  distance: number,
  offset: number,
  mirrored: boolean,
): TrackPoint {
  const pt = trackPoint(distance, offset);
  if (!mirrored) return pt;
  return {
    x: TRACK_WIDTH - pt.x,
    y: pt.y,
    angle: Math.PI - pt.angle,
    bend: pt.bend,
  };
}
