import { expect, it } from 'vitest';
import {
  FIXED_DT,
  advanceRace,
  createRace,
  interpolatedRunner,
  mulberry32,
  slowMotion,
  stepRace,
  type RaceState,
} from './index';
import { snapshotState } from './race-fixtures';

type StepHistory = {
  prevOffset: number[];
  prevDist: number[];
  prevSpeed: number[];
  prevLatDelta: number[];
};

function checkRunnerKinematics(
  seed: number,
  steps: number,
  state: RaceState,
  history: StepHistory,
): string | null {
  for (let i = 0; i < state.runners.length; i += 1) {
    const r = state.runners[i];
    if (!r) continue;
    const pOff = history.prevOffset[i] ?? r.offset;
    const pDist = history.prevDist[i] ?? r.distance;
    const pSpd = history.prevSpeed[i] ?? r.speed;
    const pLatDelta = history.prevLatDelta[i] ?? 0;

    const latDelta = r.offset - pOff;
    const latAccel = Math.abs(latDelta - pLatDelta);
    const spdDelta = Math.abs(r.speed - pSpd);

    if (Math.abs(r.offset) > 34) {
      return `seed=${seed} step=${steps} i=${i} |offset|=${Math.abs(r.offset).toFixed(4)}`;
    }
    if (Math.abs(latDelta) > 0.6) {
      return `seed=${seed} step=${steps} i=${i} |Δoffset|=${Math.abs(latDelta).toFixed(4)}`;
    }
    if (latAccel > 0.08) {
      return `seed=${seed} step=${steps} i=${i} |Δ²offset|=${latAccel.toFixed(4)}`;
    }
    if (latDelta * pLatDelta < 0 && Math.abs(latDelta) > 0.1 && Math.abs(pLatDelta) > 0.1) {
      return `seed=${seed} step=${steps} i=${i} jitter prev=${pLatDelta.toFixed(4)} cur=${latDelta.toFixed(4)}`;
    }
    if (spdDelta > 1.5) {
      return `seed=${seed} step=${steps} i=${i} |Δspeed|=${spdDelta.toFixed(4)}`;
    }
    if (r.speed < 0 || r.distance < pDist) {
      return `seed=${seed} step=${steps} i=${i} backward speed=${r.speed.toFixed(4)} dDist=${(r.distance - pDist).toFixed(4)}`;
    }

    history.prevOffset[i] = r.offset;
    history.prevDist[i] = r.distance;
    history.prevSpeed[i] = r.speed;
    history.prevLatDelta[i] = latDelta;
  }
  return null;
}

function checkPairOverlap(seed: number, steps: number, state: RaceState): string | null {
  for (let i = 0; i < state.runners.length; i += 1) {
    const a = state.runners[i];
    if (!a) continue;
    for (let j = i + 1; j < state.runners.length; j += 1) {
      const b = state.runners[j];
      if (!b) continue;
      const ds = Math.abs(a.distance - b.distance);
      const dl = Math.abs(a.offset - b.offset);
      if (ds < 32 && dl < 8) {
        return `seed=${seed} step=${steps} phase=${state.phase} pair=${i},${j} ds=${ds.toFixed(3)} dl=${dl.toFixed(3)}`;
      }
    }
  }
  return null;
}

function verifySeedKinematics(seed: number, postFinishSteps: number): void {
  const state = createRace(seed, 8);
  const history: StepHistory = {
    prevOffset: state.runners.map((r) => r.offset),
    prevDist: state.runners.map((r) => r.distance),
    prevSpeed: state.runners.map((r) => r.speed),
    prevLatDelta: state.runners.map(() => 0),
  };

  let steps = 0;
  let postSteps = 0;
  let violation: string | null = null;
  while (steps < 6000 && violation === null) {
    stepRace(state, FIXED_DT);
    steps += 1;
    violation = checkRunnerKinematics(seed, steps, state, history);
    if (violation === null) violation = checkPairOverlap(seed, steps, state);
    if (state.phase === 'finished') {
      postSteps += 1;
      if (postSteps >= postFinishSteps) break;
    }
  }

  expect(violation, violation ?? undefined).toBeNull();
  expect(state.phase).toBe('finished');
  expect(postSteps).toBe(postFinishSteps);
}

function runAtRate(seed: number, hz: number): RaceState {
  const state = createRace(seed, 8);
  const dt = 1 / hz;
  let frames = 0;
  while (state.phase !== 'finished' && frames < hz * 90) {
    advanceRace(state, dt);
    frames += 1;
  }
  return state;
}

function runErratic(seed: number): RaceState {
  const state = createRace(seed, 8);
  const rng = mulberry32(seed ^ 0x5f3759df);
  let frames = 0;
  while (state.phase !== 'finished' && frames < 10000) {
    const dt = 0.002 + rng() * 0.095;
    advanceRace(state, dt);
    frames += 1;
  }
  return state;
}

it('maintains smooth kinematics and zero overlap from start through 5s post-finish', () => {
  expect(FIXED_DT).toBe(1 / 60);
  const seeds = [...Array.from({ length: 30 }, (_, i) => i + 1), 2615756];
  const postFinishSteps = Math.round(5 / FIXED_DT);
  for (const seed of seeds) {
    verifySeedKinematics(seed, postFinishSteps);
  }
});

// Simulates 90 full races, which passes the default five seconds on a busy machine.
it('produces identical order and time across refresh rates and erratic frame deltas', { timeout: 30_000 }, () => {
  const rates = [24, 30, 60, 75, 120, 144, 240];
  for (let seed = 500; seed < 510; seed += 1) {
    const baseline = runAtRate(seed, 60);
    expect(baseline.phase).toBe('finished');
    for (const hz of rates) {
      const result = runAtRate(seed, hz);
      expect(result.order, `seed=${seed} hz=${hz}`).toEqual(baseline.order);
      expect(result.time, `seed=${seed} hz=${hz}`).toBe(baseline.time);
    }
    const erratic = runErratic(seed);
    expect(erratic.order, `seed=${seed} erratic`).toEqual(baseline.order);
    expect(erratic.time, `seed=${seed} erratic`).toBe(baseline.time);
  }
});

it('clamps advanceRace tab-switch gaps at 0.25s and ignores non-positive/NaN inputs', () => {
  const a = createRace(88, 8);
  const b = createRace(88, 8);
  advanceRace(a, 10);
  advanceRace(b, 0.25);
  expect(snapshotState(a)).toEqual(snapshotState(b));

  const before = snapshotState(a);
  for (const bad of [0, -0.5, Number.NaN, Number.NEGATIVE_INFINITY]) {
    advanceRace(a, bad);
    expect(snapshotState(a)).toEqual(before);
  }
});

it('interpolates runner positions smoothly between fixed steps and guards invalid indexes', () => {
  const state = createRace(314, 8);
  expect(() => interpolatedRunner(state, -1)).toThrow(RangeError);
  expect(() => interpolatedRunner(state, 8)).toThrow(RangeError);
  expect(() => interpolatedRunner(state, 1.5)).toThrow(RangeError);

  while (state.phase === 'gate') advanceRace(state, FIXED_DT);
  advanceRace(state, FIXED_DT * 20);

  const targetDist = state.runners[0]?.distance ?? 0;
  const targetOff = state.runners[0]?.offset ?? 0;
  const p0 = interpolatedRunner(state, 0);
  advanceRace(state, FIXED_DT * 0.5);
  const pHalf = interpolatedRunner(state, 0);
  advanceRace(state, FIXED_DT * 0.5);
  const p1 = interpolatedRunner(state, 0);

  expect(pHalf.distance).toBeGreaterThanOrEqual(p0.distance);
  expect(pHalf.distance).toBeLessThanOrEqual(p1.distance);
  expect(pHalf.distance).toBeGreaterThan(p0.distance);
  expect(pHalf.distance).toBeLessThan(p1.distance);
  expect(Math.abs(pHalf.offset)).toBeLessThanOrEqual(34);
  expect(p1.distance).toBeCloseTo(targetDist, 8);
  expect(p1.offset).toBeCloseTo(targetOff, 8);
});

it('provides smooth finish slowMotion from 1 to 0.35 and back to 1 without altering race outcome', () => {
  const plain = createRace(909, 8);
  const slowed = createRace(909, 8);

  expect(slowMotion(slowed)).toBe(1);

  let minScale = 1;
  let maxStepDelta = 0;
  let prevScale = slowMotion(slowed);
  let postFrames = 0;
  let sawPeakSlow = false;
  let frames = 0;

  while (frames < 12000) {
    const s = slowMotion(slowed);
    expect(s).toBeGreaterThanOrEqual(0.35);
    expect(s).toBeLessThanOrEqual(1);
    if (s < minScale) minScale = s;
    if (Math.abs(s - 0.35) < 1e-6) sawPeakSlow = true;
    maxStepDelta = Math.max(maxStepDelta, Math.abs(s - prevScale));
    prevScale = s;

    advanceRace(slowed, FIXED_DT * s);
    frames += 1;
    if (slowed.phase === 'finished') {
      postFrames += 1;
      if (postFrames >= Math.round(5 / FIXED_DT) && s === 1) break;
    }
  }

  while (plain.phase !== 'finished') {
    advanceRace(plain, FIXED_DT);
  }

  expect(sawPeakSlow).toBe(true);
  expect(minScale).toBeCloseTo(0.35, 6);
  expect(maxStepDelta).toBeLessThan(0.05);
  expect(slowMotion(slowed)).toBe(1);
  expect(slowed.order).toEqual(plain.order);
  expect(slowed.time).toBe(plain.time);
});
