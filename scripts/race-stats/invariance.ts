import {
  FIXED_DT,
  advanceRace,
  createRace,
  interpolatedRunner,
  mulberry32,
  slowMotion,
  type RaceState,
} from '../../src/race-sim';
import type { Config } from './stats';

const RATES = [24, 30, 60, 75, 120, 144, 240];

function matchesBaseline(state: RaceState, baseline: RaceState): boolean {
  return (
    state.time === baseline.time &&
    state.order.length === baseline.order.length &&
    state.order.every((v, idx) => v === baseline.order[idx])
  );
}

function checkSeed(seed: number, runners: number, rateMatches: Map<string, number>): number {
  let interpError = 0;
  const baseline = createRace(seed, runners);
  let baseFrames = 0;
  while (baseline.phase !== 'finished' && baseFrames < 6000) {
    advanceRace(baseline, FIXED_DT);
    baseFrames += 1;
  }

  for (const hz of RATES) {
    const state = createRace(seed, runners);
    const dt = 1 / hz;
    let frames = 0;
    while (state.phase !== 'finished' && frames < hz * 90) {
      advanceRace(state, dt);
      const pos = interpolatedRunner(state, 0);
      if (!Number.isFinite(pos.distance) || !Number.isFinite(pos.offset) || Math.abs(pos.offset) > 34) {
        interpError += 1;
      }
      frames += 1;
    }
    if (matchesBaseline(state, baseline)) {
      const key = `${hz}Hz`;
      rateMatches.set(key, (rateMatches.get(key) ?? 0) + 1);
    }
  }

  const erratic = createRace(seed, runners);
  const rng = mulberry32((seed ^ 0x9e3779b9) >>> 0);
  let eFrames = 0;
  while (erratic.phase !== 'finished' && eFrames < 12000) {
    advanceRace(erratic, 0.001 + rng() * 0.09);
    eFrames += 1;
  }
  if (matchesBaseline(erratic, baseline)) {
    rateMatches.set('erratic', (rateMatches.get('erratic') ?? 0) + 1);
  }

  const slowed = createRace(seed, runners);
  let sFrames = 0;
  while (slowed.phase !== 'finished' && sFrames < 20000) {
    advanceRace(slowed, FIXED_DT * slowMotion(slowed));
    sFrames += 1;
  }
  if (matchesBaseline(slowed, baseline)) {
    rateMatches.set('slowMo', (rateMatches.get('slowMo') ?? 0) + 1);
  }
  return interpError;
}

function checkTabClamp(seed: number, runners: number): boolean {
  const tabA = createRace(seed, runners);
  const tabB = createRace(seed, runners);
  advanceRace(tabA, 10);
  advanceRace(tabB, 0.25);
  return (
    tabA.phase === tabB.phase &&
    tabA.time === tabB.time &&
    tabA.wait === tabB.wait &&
    tabA.accumulator === tabB.accumulator &&
    tabA.runners.every((r, i) => {
      const b = tabB.runners[i];
      return b !== undefined && r.distance === b.distance && r.offset === b.offset && r.speed === b.speed;
    })
  );
}

export function runInvarianceCheck(cfg: Config, seedAt: (k: number) => number, runners: number): string[] {
  const rateMatches = new Map<string, number>();
  for (const hz of RATES) rateMatches.set(`${hz}Hz`, 0);
  rateMatches.set('erratic', 0);
  rateMatches.set('slowMo', 0);

  let interpError = 0;
  for (let k = 0; k < cfg.hzRaces; k += 1) {
    interpError += checkSeed(seedAt(k), runners, rateMatches);
  }

  const tabClampOk = checkTabClamp(seedAt(0), runners);
  const failures: string[] = [];
  console.log(`--- 3. Frame-Rate & Slow-Motion Invariance (${cfg.hzRaces} races) ---`);
  for (const [label, matches] of rateMatches.entries()) {
    console.log(`${label.padEnd(10)}: ${matches}/${cfg.hzRaces} exact match`);
    if (matches !== cfg.hzRaces) failures.push(`hzMismatch(${label})=${matches}/${cfg.hzRaces}`);
  }
  console.log(`tab-switch clamp (10s == 0.25s): ${tabClampOk ? 'PASS' : 'FAIL'}`);
  console.log(`interpolation errors:            ${interpError}`);
  if (!tabClampOk) failures.push('tabClampFail');
  if (interpError > 0) failures.push(`interpError=${interpError}`);
  return failures;
}
