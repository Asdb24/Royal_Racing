import type { RaceState } from './race-state';

export function standings(state: RaceState): number[] {
  return [
    ...state.order,
    ...state.runners
      .filter((r) => !r.finished)
      .sort((a, b) => b.distance - a.distance || a.index - b.index)
      .map((r) => r.index),
  ];
}
