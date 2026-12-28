import { clamp } from './kinematics';
import type { RunningStyle, TacticalRunner } from './pace';

export type RacePhase = 'gate' | 'run' | 'finished';

export type Runner = TacticalRunner;
export type { RunningStyle };

export type RaceState = {
  phase: RacePhase;
  time: number;
  wait: number;
  accumulator: number;
  runners: Runner[];
  order: number[];
};

export const FIXED_DT = 1 / 60;

export function interpolatedRunner(
  state: RaceState,
  index: number,
): { distance: number; offset: number } {
  if (!Number.isInteger(index) || index < 0 || index >= state.runners.length) {
    throw new RangeError(`runner index out of range: ${index}`);
  }
  const r = state.runners[index];
  if (!r) throw new RangeError(`runner index out of range: ${index}`);
  const alpha = clamp(state.accumulator / FIXED_DT, 0, 1);
  return {
    distance: r.prevDistance + (r.distance - r.prevDistance) * alpha,
    offset: r.prevOffset + (r.offset - r.prevOffset) * alpha,
  };
}
