import { expect, it } from 'vitest';
import { createRace, mulberry32, standings, stepRace, type RaceState } from './index';
import {
  MAX_OFFSET,
  assertFiniteRace,
  isPermutation,
  runToFinish,
  snapshotState,
} from './race-fixtures';

it('mulberry32 is deterministic and yields values in [0, 1)', () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  const c = mulberry32(-1);
  const d = mulberry32(0xffffffff);
  for (let i = 0; i < 50; i += 1) {
    const va = a();
    const vb = b();
    expect(va).toBe(vb);
    expect(va).toBeGreaterThanOrEqual(0);
    expect(va).toBeLessThan(1);
    expect(c()).toBe(d());
  }
});

it('is strictly deterministic for identical seeds', () => {
  const a = runToFinish(1337, 8, 1 / 60).state;
  const b = runToFinish(1337, 8, 1 / 60).state;
  expect(a.order).toEqual(b.order);
  expect(a.time).toBe(b.time);
  expect(a.phase).toBe(b.phase);
  expect(a.runners).toEqual(b.runners);
});

it('finishes all 8 runners in (25, 45) seconds across 40 seeds with >2 average lead changes', () => {
  let totalLeadChanges = 0;
  for (let seed = 1; seed <= 40; seed += 1) {
    const { state, maxAbsOffset, leadChanges } = runToFinish(seed, 8, 0.05);
    expect(state.phase).toBe('finished');
    expect(state.time).toBeGreaterThan(25);
    expect(state.time).toBeLessThan(45);
    expect(isPermutation(state.order, 8)).toBe(true);
    expect(maxAbsOffset).toBeLessThanOrEqual(MAX_OFFSET);
    totalLeadChanges += leadChanges;
  }
  expect(totalLeadChanges / 40).toBeGreaterThan(2);
});

it('is fair across saddlecloths and starting gates over 400 seeds', () => {
  const saddleWins = Array.from({ length: 8 }, () => 0);
  const gateWins = Array.from({ length: 8 }, () => 0);

  for (let seed = 1; seed <= 400; seed += 1) {
    const { state } = runToFinish(seed * 7 + 3, 8, 0.05);
    expect(state.phase).toBe('finished');
    const winnerIdx = state.order[0];
    expect(winnerIdx).toBeDefined();
    if (winnerIdx === undefined) continue;
    const winner = state.runners[winnerIdx];
    expect(winner).toBeDefined();
    if (!winner) continue;
    saddleWins[winner.index] = (saddleWins[winner.index] ?? 0) + 1;
    gateWins[winner.gate] = (gateWins[winner.gate] ?? 0) + 1;
  }

  for (let i = 0; i < 8; i += 1) {
    const sCount = saddleWins[i] ?? 0;
    const gCount = gateWins[i] ?? 0;
    expect(sCount).toBeGreaterThan(20);
    expect(sCount).toBeLessThan(85);
    expect(gCount).toBeGreaterThan(20);
    expect(gCount).toBeLessThan(85);
  }
}, 10000);

it('clamps large dt in gate and run phases', () => {
  const atStart = createRace(10, 8);
  stepRace(atStart, 300);
  const maxStartDist = Math.max(...atStart.runners.map((r) => r.distance));
  expect(maxStartDist).toBeLessThan(60);

  const midRun = createRace(10, 8);
  while (midRun.phase === 'gate') {
    stepRace(midRun, 0.05);
  }
  for (let i = 0; i < 200; i += 1) {
    stepRace(midRun, 0.05);
  }
  expect(midRun.phase).toBe('run');
  const before = midRun.runners.map((r) => r.distance);
  stepRace(midRun, 300);
  midRun.runners.forEach((r, idx) => {
    const prev = before[idx] ?? r.distance;
    expect(r.distance - prev).toBeLessThan(20);
  });
});

it('supports runner counts 2..8 and rejects invalid counts', () => {
  for (const invalid of [1, 9, 2.5, 0, -3, Number.NaN]) {
    expect(() => createRace(1, invalid)).toThrow(RangeError);
  }

  for (let count = 2; count <= 8; count += 1) {
    const { state, maxAbsOffset } = runToFinish(100 + count, count, 0.05);
    expect(state.phase).toBe('finished');
    expect(state.time).toBeGreaterThan(25);
    expect(state.time).toBeLessThan(45);
    expect(isPermutation(state.order, count)).toBe(true);
    expect(isPermutation(standings(state), count)).toBe(true);
    expect(maxAbsOffset).toBeLessThanOrEqual(MAX_OFFSET);
    const gates = state.runners.map((r) => r.gate);
    expect(isPermutation(gates, count)).toBe(true);
  }
});

it('treats dt <= 0 and NaN as exact no-ops in gate, run, and finished phases', () => {
  const checkNoOp = (state: RaceState) => {
    const expected = snapshotState(state);
    for (const badDt of [0, -0.01, -100, Number.NaN]) {
      stepRace(state, badDt);
      expect(snapshotState(state)).toEqual(expected);
    }
  };

  const gateState = createRace(55, 8);
  expect(gateState.phase).toBe('gate');
  checkNoOp(gateState);

  const runState = createRace(55, 8);
  while (runState.phase === 'gate') stepRace(runState, 0.05);
  stepRace(runState, 0.05);
  expect(runState.phase).toBe('run');
  checkNoOp(runState);

  const finishedState = runToFinish(55, 8, 0.05).state;
  expect(finishedState.phase).toBe('finished');
  checkNoOp(finishedState);
});

it('decelerates smoothly in finished phase without changing order or phase', () => {
  const { state } = runToFinish(77, 8, 0.05);
  const finishedOrder = [...state.order];
  const startSpeeds = state.runners.map((r) => r.speed);
  for (let i = 0; i < 40; i += 1) {
    stepRace(state, 0.05);
  }
  expect(state.phase).toBe('finished');
  expect(state.order).toEqual(finishedOrder);
  state.runners.forEach((r, i) => {
    const initial = startSpeeds[i] ?? 0;
    expect(r.speed).toBeLessThanOrEqual(initial);
    expect(r.speed).toBeGreaterThanOrEqual(34);
  });
});

it('produces only finite values at every step across a full race', () => {
  const state = createRace(99, 8);
  assertFiniteRace(state);
  let steps = 0;
  while (state.phase !== 'finished' && steps < 4000) {
    stepRace(state, 1 / 60);
    assertFiniteRace(state);
    steps += 1;
  }
  expect(state.phase).toBe('finished');
});

it('keeps interleaved races completely isolated from each other', () => {
  const soloA = runToFinish(11, 8, 0.05).state;
  const soloB = runToFinish(29, 6, 0.05).state;

  const interA = createRace(11, 8);
  const interB = createRace(29, 6);
  while (interA.phase !== 'finished' || interB.phase !== 'finished') {
    if (interA.phase !== 'finished') stepRace(interA, 0.05);
    if (interB.phase !== 'finished') stepRace(interB, 0.05);
  }

  expect(interA.order).toEqual(soloA.order);
  expect(interA.time).toBe(soloA.time);
  expect(interA.runners).toEqual(soloA.runners);

  expect(interB.order).toEqual(soloB.order);
  expect(interB.time).toBe(soloB.time);
  expect(interB.runners).toEqual(soloB.runners);
});

it('orders standings with finished runners first, then remaining by distance descending', () => {
  const state = createRace(21, 5);
  while (state.phase === 'gate') stepRace(state, 0.05);
  for (let i = 0; i < 40; i += 1) stepRace(state, 0.05);
  const mid = standings(state);
  expect(isPermutation(mid, 5)).toBe(true);
  for (let i = 0; i < mid.length - 1; i += 1) {
    const a = state.runners[mid[i] ?? 0];
    const b = state.runners[mid[i + 1] ?? 0];
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    if (a && b) {
      expect(a.distance).toBeGreaterThanOrEqual(b.distance);
    }
  }
});
