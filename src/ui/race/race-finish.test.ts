import { describe, expect, it } from 'vitest';
import { FINISH, advanceRace, createRace } from '@/race-sim';
import {
  PHOTO_FINISH_MARGIN,
  PHOTO_FREEZE_S,
  POST_FINISH_HOLD_S,
  createFinishTimers,
  measureFinishMargin,
  stepRaceWithFinish,
} from './race-finish';

function findSeedWithMargin(predicate: (margin: number) => boolean): number {
  for (let seed = 1; seed <= 500; seed += 1) {
    const s = createRace(seed, 8);
    for (let i = 0; i < 60 * 60; i += 1) {
      advanceRace(s, 1 / 60);
      if (s.order.length >= 2) {
        const first = s.runners[s.order[0]!]!;
        const second = s.runners[s.order[1]!]!;
        const margin = Math.abs(first.distance - second.distance);
        if (predicate(margin)) return seed;
        break;
      }
    }
  }
  throw new Error('Could not find matching race seed');
}

function runUntilWinner(seed: number, reducedMotion: boolean) {
  const state = createRace(seed, 8);
  const timers = createFinishTimers(seed);
  for (let i = 0; i < 60 * 80 && state.order.length === 0; i += 1) {
    stepRaceWithFinish(state, 1 / 60, 8, timers, reducedMotion);
  }
  return { state, timers };
}

describe('race-finish photo detection', () => {
  it('detects a photo finish (margin < half horse length) and freezes for 1.2s', () => {
    const closeSeed = findSeedWithMargin((m) => m < PHOTO_FINISH_MARGIN);
    const { state, timers } = runUntilWinner(closeSeed, false);

    expect(state.order.length).toBeGreaterThanOrEqual(1);
    expect(timers.isPhotoFinish).toBe(true);
    expect(timers.finishMargin).not.toBeNull();
    expect(timers.finishMargin!).toBeLessThan(PHOTO_FINISH_MARGIN);
    expect(timers.photoFreezeLeft).toBeCloseTo(PHOTO_FREEZE_S, 2);

    const frozenDist = state.runners[state.order[0]!]!.distance;
    stepRaceWithFinish(state, 0.5, 8, timers, false);
    expect(state.runners[state.order[0]!]!.distance).toBe(frozenDist);
    expect(timers.photoFreezeLeft).toBeGreaterThan(0);

    stepRaceWithFinish(state, 0.8, 8, timers, false);
    expect(timers.photoFreezeLeft).toBeLessThanOrEqual(0);
    // Advance past one slow-motion fixed step (0.35x speed at the wire)
    stepRaceWithFinish(state, 0.1, 8, timers, false);
    expect(state.runners[state.order[0]!]!.distance).toBeGreaterThan(frozenDist);
  });

  it('skips photo-finish freeze when reducedMotion is true', () => {
    const closeSeed = findSeedWithMargin((m) => m < PHOTO_FINISH_MARGIN);
    const { timers } = runUntilWinner(closeSeed, true);

    expect(timers.isPhotoFinish).toBe(true);
    expect(timers.photoFreezeLeft).toBe(0);
  });

  it('does not trigger photo finish or freeze for a clear win', () => {
    const clearSeed = findSeedWithMargin((m) => m >= PHOTO_FINISH_MARGIN + 5);
    const { state, timers } = runUntilWinner(clearSeed, false);

    expect(timers.isPhotoFinish).toBe(false);
    expect(timers.photoFreezeLeft).toBe(0);
    expect(measureFinishMargin(state)).toBeGreaterThanOrEqual(PHOTO_FINISH_MARGIN);
  });
});

describe('race-finish deceleration', () => {
  it('decelerates naturally after finish and holds ~5s before restarting', () => {
    const clearSeed = findSeedWithMargin((m) => m >= PHOTO_FINISH_MARGIN + 5);
    let state = createRace(clearSeed, 8);
    const timers = createFinishTimers(clearSeed);

    for (let i = 0; i < 60 * 90 && state.phase !== 'finished'; i += 1) {
      state = stepRaceWithFinish(state, 1 / 60, 8, timers, false);
    }
    expect(state.phase).toBe('finished');

    const startFinishDist = state.runners[state.order[0]!]!.distance;
    const earlyScale = timers.motionScale;

    for (let i = 0; i < 60 * 2; i += 1) {
      state = stepRaceWithFinish(state, 1 / 60, 8, timers, false);
    }
    expect(state.phase).toBe('finished');
    expect(timers.motionScale).toBeLessThan(earlyScale);
    const midFinishDist = state.runners[state.order[0]!]!.distance;
    expect(midFinishDist).toBeGreaterThan(startFinishDist);
    expect(midFinishDist).toBeLessThan(FINISH + 400);

    for (let i = 0; i < 60 * (POST_FINISH_HOLD_S - 1.5); i += 1) {
      state = stepRaceWithFinish(state, 1 / 60, 8, timers, false);
    }
    expect(state.phase).toBe('gate');
    expect(timers.seed).toBe((clearSeed + 1) >>> 0);
    expect(timers.winner).toBeNull();
    expect(timers.isPhotoFinish).toBe(false);
  });
});
