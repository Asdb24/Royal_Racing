import { FINISH, trackPoint } from './track';
import { clamp, smoothstep, type KinematicRunner } from './kinematics';

export type RunningStyle = 'front' | 'stalker' | 'closer';

export type TacticalRunner = KinematicRunner & {
  gate: number;
  passDir: -1 | 0 | 1;
  style: RunningStyle;
  midTarget: number;
  aimOffset: number;
  fanStart: number;
  stretchBias: number;
  stretchLane: number | null;
  base: number;
  early: number;
  kick: number;
  amp: number;
  freq: number;
  phase: number;
};

// Interleaved style roster so 5, 6, 7, and 8 runners all get a balanced mix.
const FULL_STYLE_ROSTER: readonly RunningStyle[] = [
  'front',
  'stalker',
  'closer',
  'front',
  'stalker',
  'closer',
  'stalker',
  'closer',
];

// Inner-rail mid-race offset band for front runners (wide enough for 2 to duel cleanly).
const FRONT_MID_TARGET_MIN = -33;
// Random spread across the front runner rail band.
const FRONT_MID_TARGET_SPAN = 11.0;
// Inner-to-mid offset floor for stalkers.
const STALKER_MID_TARGET_MIN = -32.5;
// Random spread allowing stalkers to sit slightly off the rail.
const STALKER_MID_TARGET_SPAN = 16.5;
// Inner-to-mid offset floor for closers.
const CLOSER_MID_TARGET_MIN = -32.5;
// Random spread allowing closers to tuck behind or outside the pack.
const CLOSER_MID_TARGET_SPAN = 17.0;

// Minimum segment width guard to avoid division by zero when interpolating stops.
const STOP_SPAN_EPS = 1e-6;

// Distance behind/ahead of the pack mean before the soft tether pulls horses back together.
const PACK_TETHER_DIST = 185;
// Strength of the rubber-band tether keeping races competitive and compact.
const PACK_TETHER_GAIN = 0.04;

// Race progress ratio where early speed bonus starts fading out.
const EARLY_HOLD_PR = 0.5;
// Race progress ratio where early speed bonus finishes fading into late penalty.
const EARLY_FADE_END_PR = 0.76;
// Span between EARLY_HOLD_PR and EARLY_FADE_END_PR.
const EARLY_FADE_SPAN = 0.26;
// Late stamina tax applied to runners that had strong early speed.
const EARLY_LATE_PENALTY = -0.8;

// Distance before the finish where each horse's final kick ramps up linearly.
const FINAL_KICK_DIST = 560;
// Traffic-weighted standardized bend arc-drag applied on mid-race bends (stretchLane === null).
// Zero-weighting the unblocked leader prevents unearned G1 front-runner win% skew while
// compensating trailing inner-rail traffic invariantly across 5..8 runners.
// Calibrated with scripts/race-stats/calibrate-fairness.ts.
const BEND_TRAFFIC_GAP = 45;
const BEND_ARC_DRAG = 0.0042;

// Gentle drafting slipstream behind the leader encourages mid-race lead battles without crushing front runners.
const DRAFT_START_GAP = 10;
const DRAFT_PEAK_GAP = 65;
const DRAFT_END_GAP = 155;
const DRAFT_BONUS_MAX = 1.05;
// Slight headwind slowdown when a horse leads uncontested on the front.
const LEADER_HEADWIND = -0.5;
const LEADER_HEADWIND_GAP = 6;

// Gate-break initial speed factor and ramp duration for front runners.
const FRONT_GATE_BASE = 0.36;
const FRONT_GATE_RAMP = 1.65;
// Gate-break initial speed factor and ramp duration for stalkers.
const STALKER_GATE_BASE = 0.25;
const STALKER_GATE_RAMP = 2.15;
// Gate-break initial speed factor and ramp duration for closers.
const CLOSER_GATE_BASE = 0.2;
const CLOSER_GATE_RAMP = 2.35;

// Speed delta curve (progress ratio, speed offset) for front runners.
const FRONT_STOPS: readonly (readonly [number, number])[] = [
  [0, 9.2],
  [0.18, 5.5],
  [0.45, 1.1],
  [0.68, -1.2],
  [0.85, -4.5],
  [1, -5.8],
];

// Speed delta curve (progress ratio, speed offset) for stalkers.
const STALKER_STOPS: readonly (readonly [number, number])[] = [
  [0, 0.4],
  [0.24, -1.2],
  [0.52, -0.8],
  [0.75, 1.5],
  [1, 2.3],
];

// Speed delta curve (progress ratio, speed offset) for closers.
const CLOSER_STOPS: readonly (readonly [number, number])[] = [
  [0, -8.0],
  [0.24, -4.6],
  [0.5, -0.8],
  [0.7, 4.4],
  [0.85, 10.6],
  [1, 13.6],
];

export function shuffleStyles(count: number, rng: () => number): RunningStyle[] {
  const pool: RunningStyle[] = [];
  for (let i = 0; i < count; i += 1) {
    const preset = FULL_STYLE_ROSTER[i];
    pool.push(preset ?? (i % 3 === 0 ? 'front' : i % 3 === 1 ? 'stalker' : 'closer'));
  }
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const cur = pool[i];
    const swap = pool[j];
    if (cur !== undefined && swap !== undefined) {
      pool[i] = swap;
      pool[j] = cur;
    }
  }
  return pool;
}

export function initialMidTarget(style: RunningStyle, rng: () => number): number {
  const u = rng();
  if (style === 'front') return FRONT_MID_TARGET_MIN + u * FRONT_MID_TARGET_SPAN;
  if (style === 'stalker') return STALKER_MID_TARGET_MIN + u * STALKER_MID_TARGET_SPAN;
  return CLOSER_MID_TARGET_MIN + u * CLOSER_MID_TARGET_SPAN;
}

function interpolateStops(pr: number, stops: readonly (readonly [number, number])[]): number {
  if (pr <= (stops[0]?.[0] ?? 0)) return stops[0]?.[1] ?? 0;
  for (let i = 0; i < stops.length - 1; i += 1) {
    const a = stops[i];
    const b = stops[i + 1];
    if (!a || !b) continue;
    if (pr <= b[0]) {
      const t = smoothstep((pr - a[0]) / Math.max(STOP_SPAN_EPS, b[0] - a[0]));
      return a[1] + (b[1] - a[1]) * t;
    }
  }
  return stops[stops.length - 1]?.[1] ?? 0;
}

export function styleSpeedDelta(style: RunningStyle, pr: number): number {
  if (style === 'front') return interpolateStops(pr, FRONT_STOPS);
  if (style === 'stalker') return interpolateStops(pr, STALKER_STOPS);
  return interpolateStops(pr, CLOSER_STOPS);
}

function draftingDelta(gapBehindLeader: number): number {
  if (gapBehindLeader < LEADER_HEADWIND_GAP) {
    return LEADER_HEADWIND * (1 - smoothstep(gapBehindLeader / LEADER_HEADWIND_GAP));
  }
  if (gapBehindLeader <= DRAFT_START_GAP || gapBehindLeader >= DRAFT_END_GAP) return 0;
  if (gapBehindLeader <= DRAFT_PEAK_GAP) {
    return DRAFT_BONUS_MAX * smoothstep((gapBehindLeader - DRAFT_START_GAP) / (DRAFT_PEAK_GAP - DRAFT_START_GAP));
  }
  return DRAFT_BONUS_MAX * (1 - smoothstep((gapBehindLeader - DRAFT_PEAK_GAP) / (DRAFT_END_GAP - DRAFT_PEAK_GAP)));
}

export function naturalPace(
  runner: TacticalRunner,
  time: number,
  mean: number,
  leadDist: number,
  meanOffset: number,
  packLatStd: number,
): number {
  const left = FINISH - runner.prevDistance;
  const pr = clamp(runner.prevDistance / FINISH, 0, 1);
  const diffFromMean = mean - runner.prevDistance;
  const tether =
    Math.abs(diffFromMean) > PACK_TETHER_DIST
      ? Math.sign(diffFromMean) * (Math.abs(diffFromMean) - PACK_TETHER_DIST) * PACK_TETHER_GAIN
      : 0;

  let v =
    runner.base +
    styleSpeedDelta(runner.style, pr) +
    runner.amp * Math.sin(time * runner.freq * 2 + runner.phase) +
    runner.early *
      (pr < EARLY_HOLD_PR
        ? 1
        : pr < EARLY_FADE_END_PR
          ? 1 - (pr - EARLY_HOLD_PR) / EARLY_FADE_SPAN
          : EARLY_LATE_PENALTY) +
    tether +
    draftingDelta(leadDist - runner.prevDistance);

  if (left < FINAL_KICK_DIST) {
    v += runner.kick * (1 - Math.max(left, 0) / FINAL_KICK_DIST);
  }
  if (runner.stretchLane === null && trackPoint(runner.prevDistance, runner.prevOffset).bend) {
    const trafficWeight = smoothstep((leadDist - runner.prevDistance) / BEND_TRAFFIC_GAP);
    v *= 1 - BEND_ARC_DRAG * trafficWeight * ((runner.prevOffset - meanOffset) / packLatStd);
  }
  const gateScale =
    runner.style === 'front'
      ? Math.min(1, FRONT_GATE_BASE + time / FRONT_GATE_RAMP)
      : runner.style === 'closer'
        ? Math.min(1, CLOSER_GATE_BASE + time / CLOSER_GATE_RAMP)
        : Math.min(1, STALKER_GATE_BASE + time / STALKER_GATE_RAMP);
  return v * gateScale;
}
