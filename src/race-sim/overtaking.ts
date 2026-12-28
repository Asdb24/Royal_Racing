import { LONG_CONFLICT_LAT, MAX_OFFSET, MIN_OFFSET } from './kinematics';
import type { TacticalRunner } from './pace';

// Default forward/backward distance buffer when checking if a target lane is open.
const DEFAULT_CLEAR_EXTRA_LONG = 40;
// Small inset from inner/outer rails so lane-change checks avoid hugging the hard wall.
const CLEAR_RAIL_MARGIN = 0.4;
// Extra lateral padding around the sweep corridor between current and target offsets.
const SWEEP_CORRIDOR_PAD = 0.2;
// Lookahead seconds used to project closing longitudinal distance during a pass.
const CLEAR_PREDICT_HORIZON = 0.5;
// Minimum longitudinal clearance window around a neighboring horse.
const CLEAR_MIN_LONG_WINDOW = 36;
// Assumed braking deceleration when computing closing stopping distance.
const CLEAR_BRAKE_DECEL = 44;
// Reaction-time buffer added per unit of closing speed.
const CLEAR_REACTION_TIME = 0.3;
// Strictly wider than SAFE_LAT (8.95) so entering a lane does not trigger lateral braking.
const CLEAR_LAT_GAP = 9.25;

// Distance threshold under which a horse ahead is treated as blocking even if faster.
const BLOCK_CLOSE_DIST = 84;
// Speed advantage over the horse ahead that triggers an overtake attempt.
const BLOCK_SPEED_MARGIN = 0.3;

// Lateral shift past the blocker; wider than CLEAR_LAT_GAP (9.25) for a clean pass.
const PASS_LATERAL_STEP = 9.45;
// Minimum distance kept from the inner rail when choosing an inside pass.
const PASS_INNER_RAIL_MARGIN = 0.5;
// Extra rail comfort margin before favoring an inside pass over an outside pass.
const PASS_INNER_PREF_MARGIN = 1.5;

export function isLaneClear(
  runners: readonly TacticalRunner[],
  self: TacticalRunner,
  candOff: number,
  extraLong = DEFAULT_CLEAR_EXTRA_LONG,
): boolean {
  if (candOff < MIN_OFFSET + CLEAR_RAIL_MARGIN || candOff > MAX_OFFSET - CLEAR_RAIL_MARGIN) {
    return false;
  }
  const loOff = Math.min(self.prevOffset, candOff) - SWEEP_CORRIDOR_PAD;
  const hiOff = Math.max(self.prevOffset, candOff) + SWEEP_CORRIDOR_PAD;

  for (const o of runners) {
    if (o.index === self.index) continue;
    const ds0 = o.prevDistance - self.prevDistance;
    const relV = o.prevSpeed - self.prevSpeed;
    const ds1 = ds0 + relV * CLEAR_PREDICT_HORIZON;
    const closingV = ds0 * relV < 0 ? Math.abs(relV) : 0;
    const window = Math.max(
      extraLong,
      CLEAR_MIN_LONG_WINDOW +
        (closingV * closingV) / (2 * CLEAR_BRAKE_DECEL) +
        closingV * CLEAR_REACTION_TIME,
    );
    const closeLong = Math.min(Math.abs(ds0), Math.abs(ds1)) < window || ds0 * ds1 <= 0;
    if (!closeLong) continue;

    if (Math.abs(o.prevOffset - candOff) < CLEAR_LAT_GAP) return false;
    if (o.prevOffset > loOff && o.prevOffset < hiOff) return false;
  }
  return true;
}

export function findBlockingAhead(
  runners: readonly TacticalRunner[],
  self: TacticalRunner,
  vPace: number,
  lookAhead: number,
): TacticalRunner | null {
  let ahead: TacticalRunner | null = null;
  let bestDist = Infinity;
  for (const o of runners) {
    if (o.index === self.index) continue;
    const ds = o.prevDistance - self.prevDistance;
    if (ds <= 0 || ds >= lookAhead) continue;
    if (Math.abs(o.prevOffset - self.prevOffset) >= LONG_CONFLICT_LAT) continue;
    if (ds < BLOCK_CLOSE_DIST || vPace > o.prevSpeed + BLOCK_SPEED_MARGIN) {
      if (ds < bestDist) {
        bestDist = ds;
        ahead = o;
      }
    }
  }
  return ahead;
}

export function choosePassingOffset(
  runners: readonly TacticalRunner[],
  self: TacticalRunner,
  ahead: TacticalRunner,
  outerCap: number,
  preferOutside: boolean,
): number {
  const outOff = ahead.prevOffset + PASS_LATERAL_STEP;
  const inOff = ahead.prevOffset - PASS_LATERAL_STEP;
  const outClear = outOff <= outerCap && isLaneClear(runners, self, outOff);
  const inClear = inOff >= MIN_OFFSET + PASS_INNER_RAIL_MARGIN && isLaneClear(runners, self, inOff);

  if (self.passDir === 1 && outClear) return outOff;
  if (self.passDir === -1 && inClear) return inOff;

  if (outClear && inClear) {
    const dir: -1 | 1 = preferOutside ? 1 : inOff > MIN_OFFSET + PASS_INNER_PREF_MARGIN ? -1 : 1;
    self.passDir = dir;
    return dir === 1 ? outOff : inOff;
  }
  if (inClear) {
    self.passDir = -1;
    return inOff;
  }
  if (outClear) {
    self.passDir = 1;
    return outOff;
  }
  const out2Off = ahead.prevOffset + PASS_LATERAL_STEP * 2;
  if (out2Off <= outerCap && isLaneClear(runners, self, out2Off)) {
    self.passDir = 1;
    return out2Off;
  }
  self.passDir = 0;
  return self.prevOffset;
}
