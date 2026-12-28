import { FINISH } from './track';
import { smoothstep } from './kinematics';
import { interpolatedRunner, type RaceState } from './race-state';

const SLOW_MIN = 0.35;
const SLOW_RAMP_DOWN_START = FINISH - 130;
const SLOW_HOLD_START = FINISH - 35;
const SLOW_HOLD_END = FINISH + 35;
const SLOW_RAMP_UP_END = FINISH + 145;

export function slowMotion(state: RaceState): number {
  let lead = -Infinity;
  for (let i = 0; i < state.runners.length; i += 1) {
    const pos = interpolatedRunner(state, i);
    if (pos.distance > lead) lead = pos.distance;
  }
  if (lead <= SLOW_RAMP_DOWN_START || lead >= SLOW_RAMP_UP_END) return 1;
  if (lead >= SLOW_HOLD_START && lead <= SLOW_HOLD_END) return SLOW_MIN;
  if (lead < SLOW_HOLD_START) {
    return (
      1 -
      (1 - SLOW_MIN) *
        smoothstep((lead - SLOW_RAMP_DOWN_START) / (SLOW_HOLD_START - SLOW_RAMP_DOWN_START))
    );
  }
  return (
    SLOW_MIN +
    (1 - SLOW_MIN) * smoothstep((lead - SLOW_HOLD_END) / (SLOW_RAMP_UP_END - SLOW_HOLD_END))
  );
}
