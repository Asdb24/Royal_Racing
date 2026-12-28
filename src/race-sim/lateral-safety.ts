import {
  A_LAT_BRAKE,
  A_LAT_MAX,
  LAT_CLOSE_WINDOW,
  LAT_CONFLICT_WINDOW,
  LAT_CRIT_WINDOW,
  MAX_OFFSET,
  MIN_OFFSET,
  SAFE_LAT,
  SAFE_LAT_CRIT,
  V_LAT_MAX,
  clamp,
  maxSafeSpeed,
  stopDist,
  type KinematicRunner,
} from './kinematics';

type LatBounds = {
  farMin: number;
  farMax: number;
  closeMin: number;
  closeMax: number;
  critMin: number;
  critMax: number;
};

function hasLongConflict(h: KinematicRunner, o: KinematicRunner): boolean {
  const ds0 = o.prevDistance - h.prevDistance;
  const absDs0 = Math.abs(ds0);
  const relV = o.prevSpeed - h.prevSpeed;
  const ds1 = ds0 + relV * 0.55;
  if (ds0 * ds1 <= 0) return true;
  const minAbsDs = Math.min(absDs0, Math.abs(ds1));
  const closingV = ds0 * relV < 0 ? Math.abs(relV) : 0;
  const brakeWindow = 42 + (closingV * closingV) / (2 * 40) + closingV * 0.45;
  return minAbsDs < Math.max(LAT_CONFLICT_WINDOW, brakeWindow);
}

function tightenNeighborBound(
  bounds: LatBounds,
  h: KinematicRunner,
  o: KinematicRunner,
  stepDt: number,
): void {
  const absDs0 = Math.abs(o.prevDistance - h.prevDistance);
  const isCrit = absDs0 < LAT_CRIT_WINDOW;
  const isClose = !isCrit && absDs0 < LAT_CLOSE_WINDOW;
  const safeGap = isCrit ? SAFE_LAT_CRIT : SAFE_LAT;
  const isOuter = o.prevOffset > h.prevOffset || (o.prevOffset === h.prevOffset && o.index > h.index);

  if (isOuter) {
    const dl = o.prevOffset - h.prevOffset;
    const oClosing = o.prevLatVel < 0 ? -o.prevLatVel : 0;
    const oShift = stopDist(oClosing, A_LAT_BRAKE, stepDt);
    const bound =
      dl > safeGap
        ? maxSafeSpeed(Math.max(0, (dl - safeGap - oShift) * 0.5), A_LAT_BRAKE, stepDt)
        : isCrit && dl >= 2.0
          ? -Math.min(14, (safeGap - dl) * 9)
          : 0;
    if (isCrit) bounds.critMax = Math.min(bounds.critMax, bound);
    else if (isClose) bounds.closeMax = Math.min(bounds.closeMax, bound);
    else bounds.farMax = Math.min(bounds.farMax, bound);
    return;
  }

  const dl = h.prevOffset - o.prevOffset;
  const oClosing = o.prevLatVel > 0 ? o.prevLatVel : 0;
  const oShift = stopDist(oClosing, A_LAT_BRAKE, stepDt);
  const bound =
    dl > safeGap
      ? -maxSafeSpeed(Math.max(0, (dl - safeGap - oShift) * 0.5), A_LAT_BRAKE, stepDt)
      : isCrit && dl >= 2.0
        ? Math.min(14, (safeGap - dl) * 9)
        : 0;
  if (isCrit) bounds.critMin = Math.max(bounds.critMin, bound);
  else if (isClose) bounds.closeMin = Math.max(bounds.closeMin, bound);
  else bounds.farMin = Math.max(bounds.farMin, bound);
}

function applyLatBounds(desired: number, bounds: LatBounds, railMin: number, railMax: number): number {
  const afterFar =
    bounds.farMin <= bounds.farMax
      ? clamp(desired, bounds.farMin, bounds.farMax)
      : (bounds.farMin + bounds.farMax) * 0.5;
  const afterClose =
    bounds.closeMin <= bounds.closeMax
      ? clamp(afterFar, bounds.closeMin, bounds.closeMax)
      : (bounds.closeMin + bounds.closeMax) * 0.5;
  const afterCrit =
    bounds.critMin <= bounds.critMax
      ? clamp(afterClose, bounds.critMin, bounds.critMax)
      : (bounds.critMin + bounds.critMax) * 0.5;
  return clamp(afterCrit, railMin, railMax);
}

export function resolveLateralStep(
  runners: readonly KinematicRunner[],
  desiredLatVels: readonly number[],
  stepDt: number,
): void {
  const maxDvLat = A_LAT_MAX * stepDt;
  for (let i = 0; i < runners.length; i += 1) {
    const h = runners[i];
    if (!h) continue;

    const bounds: LatBounds = {
      farMin: -V_LAT_MAX,
      farMax: V_LAT_MAX,
      closeMin: -V_LAT_MAX,
      closeMax: V_LAT_MAX,
      critMin: -V_LAT_MAX,
      critMax: V_LAT_MAX,
    };

    for (const o of runners) {
      if (o.index === h.index || !hasLongConflict(h, o)) continue;
      tightenNeighborBound(bounds, h, o, stepDt);
    }

    const railMin = -maxSafeSpeed(h.prevOffset - MIN_OFFSET, A_LAT_BRAKE, stepDt);
    const railMax = maxSafeSpeed(MAX_OFFSET - h.prevOffset, A_LAT_BRAKE, stepDt);
    const vTarget = applyLatBounds(desiredLatVels[i] ?? 0, bounds, railMin, railMax);
    const nextLatVel = clamp(
      clamp(vTarget, h.prevLatVel - maxDvLat, h.prevLatVel + maxDvLat),
      -V_LAT_MAX,
      V_LAT_MAX,
    );

    h.latVel = nextLatVel;
    const nextOffset = h.prevOffset + nextLatVel * stepDt;
    if (nextOffset <= MIN_OFFSET) {
      h.offset = MIN_OFFSET;
      if (h.latVel < 0) h.latVel = 0;
    } else if (nextOffset >= MAX_OFFSET) {
      h.offset = MAX_OFFSET;
      if (h.latVel > 0) h.latVel = 0;
    } else {
      h.offset = nextOffset;
    }
  }
}
