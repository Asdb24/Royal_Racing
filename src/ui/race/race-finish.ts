import {
  advanceRace,
  createRace,
  slowMotion,
  type RacePhase,
  type RaceState,
} from '@/race-sim';

// Half a rendered horse length in viewBox/track distance units
export const PHOTO_FINISH_MARGIN = 20;
export const PHOTO_FREEZE_S = 1.2;
export const POST_FINISH_HOLD_S = 5.0;

export interface FinishTimers {
  seed: number;
  phase: RacePhase;
  winner: number | null;
  finishMargin: number | null;
  isPhotoFinish: boolean;
  photoFreezeLeft: number;
  postFinish: number;
  motionScale: number;
}

export function createFinishTimers(seed: number): FinishTimers {
  return {
    seed,
    phase: 'gate',
    winner: null,
    finishMargin: null,
    isPhotoFinish: false,
    photoFreezeLeft: 0,
    postFinish: 0,
    motionScale: 1,
  };
}

export function measureFinishMargin(state: RaceState): number {
  const firstIdx = state.order[0];
  if (firstIdx === undefined) return Infinity;
  const first = state.runners[firstIdx];
  if (!first) return Infinity;

  const secondIdx = state.order[1];
  if (secondIdx !== undefined) {
    const second = state.runners[secondIdx];
    if (second) return Math.max(0, Math.abs(first.distance - second.distance));
  }

  let closestDist = -Infinity;
  for (let i = 0; i < state.runners.length; i += 1) {
    if (i === firstIdx) continue;
    const r = state.runners[i];
    if (r && r.distance > closestDist) closestDist = r.distance;
  }
  return Number.isFinite(closestDist) ? Math.max(0, first.distance - closestDist) : Infinity;
}

export function stepRaceWithFinish(
  state: RaceState,
  elapsed: number,
  count: number,
  timers: FinishTimers,
  reducedMotion: boolean,
  holdRestart = false,
): RaceState {
  if (timers.photoFreezeLeft > 0) {
    timers.photoFreezeLeft = Math.max(0, timers.photoFreezeLeft - elapsed);
    if (!reducedMotion) return state;
    timers.photoFreezeLeft = 0;
  }

  if (state.phase !== 'finished') {
    const hadWinner = state.order.length > 0;
    advanceRace(state, elapsed * slowMotion(state));
    if (!hadWinner && state.order.length > 0) {
      const margin = measureFinishMargin(state);
      timers.finishMargin = margin;
      timers.isPhotoFinish = margin < PHOTO_FINISH_MARGIN;
      if (timers.isPhotoFinish && !reducedMotion) {
        timers.photoFreezeLeft = PHOTO_FREEZE_S;
      }
    }
    timers.motionScale = 1;
    return state;
  }

  timers.postFinish += elapsed;
  const progress = Math.min(1, timers.postFinish / POST_FINISH_HOLD_S);
  const coastScale = Math.max(0.03, 0.68 * Math.pow(1 - progress, 2.2));
  advanceRace(state, elapsed * coastScale);
  timers.motionScale = Math.max(0.08, Math.pow(1 - progress, 1.6));

  if (holdRestart || timers.postFinish < POST_FINISH_HOLD_S) return state;

  timers.seed = (timers.seed + 1) >>> 0;
  timers.phase = 'gate';
  timers.winner = null;
  timers.finishMargin = null;
  timers.isPhotoFinish = false;
  timers.photoFreezeLeft = 0;
  timers.postFinish = 0;
  timers.motionScale = 1;
  return createRace(timers.seed, count);
}
