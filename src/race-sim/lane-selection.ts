import { trackPoint } from './track';
import {
  A_LAT_COMFORT,
  MAX_OFFSET,
  MIN_OFFSET,
  V_LAT_MAX,
  clamp,
  maxSafeSpeed,
  smoothstep,
} from './kinematics';
import { choosePassingOffset, findBlockingAhead } from './overtaking';
import type { TacticalRunner } from './pace';

// Leader distance at which runners latch onto conflict-free homestretch target lanes.
const STRETCH_LATCH_LEAD = 1850;
// Distance over which runners smoothly fan out into their homestretch lanes.
const STRETCH_FAN_LEN = 260;
// Entry to the home straight where full-width outside passing unlocks.
const HOMESTRETCH_START = 2160;
// Mid-race outer cap keeping the pack condensed on the inner half of the track.
const MID_PASS_OUTER_CAP = 0;

// Rail inset margin for assigned homestretch lanes.
const STRETCH_RAIL_MARGIN = 0.8;
// Edge inset used when spacing conflict-free homestretch lanes across the full width.
const STRETCH_EDGE_MARGIN = 1.4;
// Maximum spacing between adjacent stretch lanes (strictly > SAFE_LAT 8.95 for n = 5..7).
const STRETCH_LANE_STEP_MAX = 9.8;
// Longitudinal clearances and horizon permitting deadlock-free disjoint adjacent swaps.
const STRETCH_SWAP_MIN_DS = 56;
const STRETCH_SWAP_FUTURE_DS = 48;
const STRETCH_SWAP_HORIZON = 0.8;
// Longer horizons used by the rare Pass-2 fallback so staircase packs still swap cleanly.
const STRETCH_FALLBACK_H1 = 3.5;
const STRETCH_FALLBACK_H2 = 6.0;
const STRETCH_FALLBACK_MIN_SCORE = 45;

// Leader hugs the inner rail with a blend toward its own midTarget.
const LEADER_RAIL_TARGET = -33.0;
const LEADER_RAIL_WEIGHT = 0.75;
const LEADER_MID_WEIGHT = 0.25;
// Subtle inward lean on bends and relaxed outward drift on straights.
const BEND_INNER_BIAS = -1.4;
const STRAIGHT_OUTER_BIAS = 1.2;
// Organic lateral meander amplitude and frequency so horses weave and swap lines mid-race.
const MID_MEANDER_AMP = 2.8;
const MID_MEANDER_FREQ = 0.52;
// Inner rail clearance kept by mid-race baseline targets.
const MID_RAIL_MARGIN = 0.5;

// Forward lookahead distance for spotting blockers before and after entering the stretch.
const EARLY_LOOKAHEAD = 136;
const STRETCH_LOOKAHEAD = 155;
// Early breakaway distance before horses must respect MID_PASS_OUTER_CAP.
const EARLY_FREE_CAP_DIST = 650;
// Outer rail clearance margins during early-race and stretch passes.
const EARLY_PASS_OUTER_MARGIN = 0.5;
const STRETCH_PASS_OUTER_MARGIN = 0.6;
// Horses tucked deeper than this prefer passing on the outside.
const PREFER_OUTSIDE_OFFSET = -26;
// Distance window over which horses merge from gate lanes into mid-race pack targets.
const EARLY_MERGE_DIST = 680;
const EARLY_MERGE_DONE_DIST = 520;
const EARLY_MERGE_BASE = 0.35;
const EARLY_MERGE_GAIN = 0.65;

// Gentle homestretch lateral wave kept strictly inside the conflict-free lane margin (9.314 - 8.55).
const STRETCH_DRIFT_AMP = 0.36;
const STRETCH_DRIFT_FREQ = 0.6;
// First-order smoothing rate converting desired offset into aimOffset.
const AIM_RESPONSE_RATE = 2.0;
// Natural curved sweep rate as runners fan out into their homestretch lanes.
const STRETCH_AIM_RESPONSE_RATE = 2.6;

function longitudinalRank(runners: readonly TacticalRunner[], self: TacticalRunner): number {
  let rank = 0;
  for (const o of runners) {
    if (o.index === self.index) continue;
    if (
      o.prevDistance > self.prevDistance ||
      (o.prevDistance === self.prevDistance && o.index < self.index)
    ) {
      rank += 1;
    }
  }
  return rank;
}

function canSwapAdjacentStretch(
  runners: readonly TacticalRunner[],
  ia: number | undefined,
  ib: number | undefined,
): boolean {
  if (ia === undefined || ib === undefined) return false;
  const a = runners[ia];
  const b = runners[ib];
  if (!a || !b) return false;
  const ds0 = b.prevDistance - a.prevDistance;
  const ds1 = ds0 + (b.prevSpeed - a.prevSpeed) * STRETCH_SWAP_HORIZON;
  if (Math.abs(ds0) < STRETCH_SWAP_MIN_DS || Math.abs(ds1) < STRETCH_SWAP_FUTURE_DS) return false;
  return a.stretchBias > b.stretchBias;
}

function applyFallbackStretchSwaps(
  runners: readonly TacticalRunner[],
  order: number[],
  swapped: Uint8Array,
  initialSwaps: number,
): void {
  const cands: { k: number; score: number }[] = [];
  for (let k = 0; k < order.length - 1; k += 1) {
    if (swapped[k] || swapped[k + 1]) continue;
    const ia = order[k];
    const ib = order[k + 1];
    const a = ia !== undefined ? runners[ia] : undefined;
    const b = ib !== undefined ? runners[ib] : undefined;
    if (!a || !b) continue;
    const ds0 = b.prevDistance - a.prevDistance;
    const relV = b.prevSpeed - a.prevSpeed;
    const score = Math.max(
      Math.abs(ds0 + relV * STRETCH_FALLBACK_H1),
      Math.abs(ds0 + relV * STRETCH_FALLBACK_H2),
    );
    if (score >= STRETCH_FALLBACK_MIN_SCORE) cands.push({ k, score });
  }
  cands.sort((x, y) => y.score - x.score);
  let swaps = initialSwaps;
  for (const { k } of cands) {
    if (swaps >= 2) break;
    if (swapped[k] || swapped[k + 1]) continue;
    const ia = order[k];
    const ib = order[k + 1];
    if (ia === undefined || ib === undefined) continue;
    order[k] = ib;
    order[k + 1] = ia;
    swapped[k] = 1;
    swapped[k + 1] = 1;
    swaps += 1;
  }
}

function assignOrganicStretchLane(
  runners: readonly TacticalRunner[],
  self: TacticalRunner,
): number {
  const order = Array.from({ length: runners.length }, (_, i) => i).sort((ia, ib) => {
    const a = runners[ia];
    const b = runners[ib];
    if (!a || !b) return 0;
    return a.prevOffset - b.prevOffset || a.index - b.index;
  });
  const swapped = new Uint8Array(order.length);
  let swaps = 0;
  for (let k = 0; k < order.length - 1; k += 1) {
    const ia = order[k];
    const ib = order[k + 1];
    if (ia === undefined || ib === undefined || !canSwapAdjacentStretch(runners, ia, ib)) continue;
    order[k] = ib;
    order[k + 1] = ia;
    swapped[k] = 1;
    swapped[k + 1] = 1;
    swaps += 1;
    k += 1;
  }
  if (swaps < 2) applyFallbackStretchSwaps(runners, order, swapped, swaps);
  const latRank = Math.max(0, order.findIndex((idx) => runners[idx]?.index === self.index));
  const maxSpan = MAX_OFFSET - MIN_OFFSET - STRETCH_EDGE_MARGIN * 2;
  const laneStep = Math.min(STRETCH_LANE_STEP_MAX, maxSpan / Math.max(1, runners.length - 1));
  return MIN_OFFSET + STRETCH_EDGE_MARGIN + latRank * laneStep;
}

function baseMidTarget(runners: readonly TacticalRunner[], self: TacticalRunner, time: number): number {
  const rank = longitudinalRank(runners, self);
  const core =
    rank === 0
      ? LEADER_RAIL_TARGET * LEADER_RAIL_WEIGHT + self.midTarget * LEADER_MID_WEIGHT
      : self.midTarget;
  const onBend = trackPoint(self.prevDistance, self.prevOffset).bend;
  const bendBias =
    (onBend ? BEND_INNER_BIAS : STRAIGHT_OUTER_BIAS) * (0.5 + 0.5 * Math.abs(self.stretchBias));
  const meander = MID_MEANDER_AMP * Math.sin(time * MID_MEANDER_FREQ + self.phase);
  return clamp(core + bendBias + meander, MIN_OFFSET + MID_RAIL_MARGIN, MID_PASS_OUTER_CAP);
}

function chooseTargetInEarlyOrMid(
  runners: readonly TacticalRunner[],
  self: TacticalRunner,
  vPace: number,
  time: number,
): number {
  const ahead = findBlockingAhead(runners, self, vPace, EARLY_LOOKAHEAD);
  if (ahead) {
    const cap =
      self.prevDistance < EARLY_FREE_CAP_DIST
        ? MAX_OFFSET - EARLY_PASS_OUTER_MARGIN
        : MID_PASS_OUTER_CAP;
    return choosePassingOffset(runners, self, ahead, cap, self.prevOffset < PREFER_OUTSIDE_OFFSET);
  }
  self.passDir = 0;
  const target = baseMidTarget(runners, self, time);
  const mergeT = smoothstep(self.prevDistance / EARLY_MERGE_DIST);
  const blended = self.prevOffset + (target - self.prevOffset) * (EARLY_MERGE_BASE + EARLY_MERGE_GAIN * mergeT);
  return self.prevDistance >= EARLY_MERGE_DONE_DIST ? target : blended;
}

function chooseTargetInStretch(
  runners: readonly TacticalRunner[],
  self: TacticalRunner,
  vPace: number,
  time: number,
  leadDist: number,
): number {
  const fanT = smoothstep((leadDist - self.fanStart) / STRETCH_FAN_LEN);
  const midOff = baseMidTarget(runners, self, time);
  const drift = STRETCH_DRIFT_AMP * Math.sin(time * STRETCH_DRIFT_FREQ + self.phase);
  const stretchTarget = clamp(
    (self.stretchLane ?? self.prevOffset) + drift,
    MIN_OFFSET + STRETCH_RAIL_MARGIN,
    MAX_OFFSET - STRETCH_RAIL_MARGIN,
  );
  const ahead = findBlockingAhead(
    runners,
    self,
    vPace,
    self.prevDistance >= HOMESTRETCH_START ? STRETCH_LOOKAHEAD : EARLY_LOOKAHEAD,
  );
  if (ahead && fanT < 0.75) {
    const passOff = choosePassingOffset(
      runners,
      self,
      ahead,
      MAX_OFFSET - STRETCH_PASS_OUTER_MARGIN,
      self.stretchBias >= 0,
    );
    if (passOff !== self.prevOffset) return passOff;
  }
  self.passDir = 0;
  return midOff + (stretchTarget - midOff) * fanT;
}

export function chooseDesiredLatVel(
  runners: readonly TacticalRunner[],
  self: TacticalRunner,
  vPace: number,
  time: number,
  isFinishedPhase: boolean,
  stepDt: number,
): number {
  if (isFinishedPhase || self.finished) return 0;

  let leadDist = -Infinity;
  for (const o of runners) {
    if (o.prevDistance > leadDist) leadDist = o.prevDistance;
  }
  if (leadDist >= STRETCH_LATCH_LEAD && self.stretchLane === null) {
    self.stretchLane = assignOrganicStretchLane(runners, self);
  }

  const inStretch = leadDist >= self.fanStart;
  const wantOffset = inStretch
    ? chooseTargetInStretch(runners, self, vPace, time, leadDist)
    : chooseTargetInEarlyOrMid(runners, self, vPace, time);

  const responseRate = inStretch ? STRETCH_AIM_RESPONSE_RATE : AIM_RESPONSE_RATE;
  self.aimOffset += (wantOffset - self.aimOffset) * Math.min(1, stepDt * responseRate);
  const err = self.aimOffset - self.prevOffset;
  const absErr = Math.abs(err);
  if (absErr <= 0) return 0;
  return Math.sign(err) * Math.min(V_LAT_MAX, maxSafeSpeed(absErr, A_LAT_COMFORT, stepDt));
}
