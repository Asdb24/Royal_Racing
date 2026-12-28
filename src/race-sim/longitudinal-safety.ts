import {
  HARD_LONG_BUFFER,
  LONG_BRAKE_ACCEL,
  LONG_CONFLICT_LAT,
  MAX_DSPEED_PER_SEC,
  SAFE_LONG,
  clamp,
  maxSafeSpeed,
  type FinishCrossing,
  type KinematicRunner,
} from './kinematics';

// First-order speed recovery rate toward pace target (still clamped by MAX_DSPEED_PER_SEC).
const SPEED_RESPONSE_RATE = 6;

function hasLongLatOverlap(ahead: KinematicRunner, h: KinematicRunner): boolean {
  const prevDiff = ahead.prevOffset - h.prevOffset;
  const curDiff = ahead.offset - h.offset;
  if (Math.min(Math.abs(prevDiff), Math.abs(curDiff)) < LONG_CONFLICT_LAT) return true;
  return prevDiff * curDiff <= 0;
}

function capSpeedBehindAhead(
  vNext: number,
  h: KinematicRunner,
  ahead: KinematicRunner,
  stepDt: number,
  isFinishedPhase: boolean,
): number {
  const aheadDecel = Math.min(0, (ahead.speed - ahead.prevSpeed) / stepDt);
  const aEff = Math.max(24, LONG_BRAKE_ACCEL + aheadDecel);
  const gap0 = ahead.prevDistance - h.prevDistance - SAFE_LONG;
  const minFollow =
    isFinishedPhase && gap0 >= -3.5
      ? ahead.speed
      : gap0 >= -1
        ? ahead.speed
        : Math.max(0, ahead.speed - 4);
  let vSafe = gap0 <= 0 ? minFollow : ahead.speed + maxSafeSpeed(gap0, aEff, stepDt);
  const vHard = (ahead.distance - HARD_LONG_BUFFER - h.prevDistance) / stepDt;
  if (vHard < vSafe) vSafe = Math.max(0, vHard);
  return vSafe < vNext ? vSafe : vNext;
}

function orderByPrevDistance(runners: readonly KinematicRunner[]): number[] {
  return Array.from({ length: runners.length }, (_, i) => i).sort((ia, ib) => {
    const a = runners[ia];
    const b = runners[ib];
    if (!a || !b) return 0;
    return b.prevDistance - a.prevDistance || a.index - b.index;
  });
}

export function resolveLongitudinalStep(
  runners: readonly KinematicRunner[],
  paceTargets: readonly number[],
  stepDt: number,
  isFinishedPhase: boolean,
  finishDistance: number,
): FinishCrossing[] {
  const sorted = orderByPrevDistance(runners);
  const maxDv = MAX_DSPEED_PER_SEC * stepDt;
  const newlyFinished: FinishCrossing[] = [];

  for (let rank = 0; rank < runners.length; rank += 1) {
    const idx = sorted[rank];
    if (idx === undefined) continue;
    const h = runners[idx];
    if (!h) continue;

    const vPace = paceTargets[idx] ?? h.prevSpeed;
    let vNext =
      isFinishedPhase || h.finished
        ? vPace
        : h.prevSpeed + (vPace - h.prevSpeed) * Math.min(1, stepDt * SPEED_RESPONSE_RATE);
    vNext = clamp(vNext, Math.max(0, h.prevSpeed - maxDv), h.prevSpeed + maxDv);

    for (let aheadRank = 0; aheadRank < rank; aheadRank += 1) {
      const aheadIdx = sorted[aheadRank];
      if (aheadIdx === undefined) continue;
      const ahead = runners[aheadIdx];
      if (!ahead || !hasLongLatOverlap(ahead, h)) continue;
      vNext = capSpeedBehindAhead(vNext, h, ahead, stepDt, isFinishedPhase);
    }

    h.speed = Math.max(0, clamp(vNext, Math.max(0, h.prevSpeed - maxDv), h.prevSpeed + maxDv));
    h.distance = h.prevDistance + h.speed * stepDt;
    h.gait += stepDt * h.speed * 0.17;

    if (!isFinishedPhase && !h.finished && h.distance >= finishDistance) {
      h.finished = true;
      const delta = h.distance - h.prevDistance;
      const frac = delta > 0 ? (finishDistance - h.prevDistance) / delta : 0;
      newlyFinished.push({ index: h.index, frac, distance: h.distance });
    }
  }

  newlyFinished.sort((a, b) => a.frac - b.frac || b.distance - a.distance || a.index - b.index);
  return newlyFinished;
}
