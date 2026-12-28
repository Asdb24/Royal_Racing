import { expect, it } from 'vitest';
import {
  FINISH,
  FIXED_DT,
  HALF_WIDTH,
  RADIUS,
  STRAIGHT_LENGTH,
  createRace,
  stepRace,
  type RaceState,
} from './index';

type RealismAccum = {
  crossings: number[];
  backWidths: number[];
  bendWidths: number[];
  finalWidths: number[];
  midSpreads: number[];
  travelCVs: number[];
  pairCorrs: number[];
  midSteps: number;
  railSteps: number;
  initWidthSum: number;
};

const HALF_ARC = Math.PI * RADIUS;
const BACK_START = STRAIGHT_LENGTH + HALF_ARC;
const BACK_END = BACK_START + STRAIGHT_LENGTH;
const BEND_END = BACK_END + HALF_ARC;
const FINAL_150_START = FINISH - 150;
const MIN_RAIL = -(HALF_WIDTH - 8);
const SAMPLE_COUNT = 24;

function median(arr: readonly number[]): number {
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[m] ?? 0) : ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2;
}

function pearson(xs: readonly number[], ys: readonly number[]): number {
  const n = xs.length;
  if (n < 2) return 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i += 1) {
    sx += xs[i] ?? 0;
    sy += ys[i] ?? 0;
  }
  const mx = sx / n;
  const my = sy / n;
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = (xs[i] ?? 0) - mx;
    const dy = (ys[i] ?? 0) - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const den = Math.sqrt(dx2 * dy2);
  return den > 1e-12 ? num / den : 0;
}

function initPairSigns(initOffs: readonly number[]): Map<string, number> {
  const prevSigns = new Map<string, number>();
  for (let i = 0; i < 8; i += 1) {
    for (let j = i + 1; j < 8; j += 1) {
      const diff = (initOffs[i] ?? 0) - (initOffs[j] ?? 0);
      prevSigns.set(`${i},${j}`, diff > 0 ? 1 : diff < 0 ? -1 : 0);
    }
  }
  return prevSigns;
}

function updatePairCrossings(state: RaceState, prevSigns: Map<string, number>): number {
  let crossed = 0;
  for (let i = 0; i < 8; i += 1) {
    const ri = state.runners[i];
    if (!ri) continue;
    for (let j = i + 1; j < 8; j += 1) {
      const rj = state.runners[j];
      if (!rj) continue;
      const key = `${i},${j}`;
      const diff = ri.offset - rj.offset;
      const sign = diff > 0 ? 1 : diff < 0 ? -1 : 0;
      const prev = prevSigns.get(key) ?? 0;
      if (prev !== 0 && sign !== 0 && sign !== prev) {
        crossed += 1;
        prevSigns.set(key, sign);
      } else if (prev === 0 && sign !== 0) {
        prevSigns.set(key, sign);
      }
    }
  }
  return crossed;
}

function averagePairCorrelation(dOffSeries: readonly number[][]): number {
  let corrSum = 0;
  let corrPairs = 0;
  for (let i = 0; i < 8; i += 1) {
    const si = dOffSeries[i];
    if (!si) continue;
    for (let j = i + 1; j < 8; j += 1) {
      const sj = dOffSeries[j];
      if (!sj) continue;
      corrSum += pearson(si, sj);
      corrPairs += 1;
    }
  }
  return corrPairs > 0 ? corrSum / corrPairs : 0;
}

function measureRace(seed: number, accum: RealismAccum): void {
  const state = createRace(seed, 8);
  const initOffs = state.runners.map((r) => r.offset);
  accum.initWidthSum += Math.max(...initOffs) - Math.min(...initOffs);

  const prevSigns = initPairSigns(initOffs);
  const prevOffs = [...initOffs];
  const dOffSeries: number[][] = Array.from({ length: 8 }, () => []);
  const travel = Array.from({ length: 8 }, () => 0);
  let raceCrossings = 0;
  let steps = 0;

  while (state.phase !== 'finished' && steps < 6000) {
    stepRace(state, FIXED_DT);
    steps += 1;
    if (state.phase === 'gate') continue;

    let minO = Infinity;
    let maxO = -Infinity;
    let minD = Infinity;
    let maxD = -Infinity;
    let sumD = 0;
    for (let i = 0; i < 8; i += 1) {
      const r = state.runners[i];
      if (!r) continue;
      const dOff = r.offset - (prevOffs[i] ?? r.offset);
      dOffSeries[i]?.push(dOff);
      travel[i] = (travel[i] ?? 0) + Math.abs(dOff);
      prevOffs[i] = r.offset;
      minO = Math.min(minO, r.offset);
      maxO = Math.max(maxO, r.offset);
      minD = Math.min(minD, r.distance);
      maxD = Math.max(maxD, r.distance);
      sumD += r.distance;
    }

    const meanD = sumD / 8;
    const width = maxO - minO;
    raceCrossings += updatePairCrossings(state, prevSigns);

    if (meanD >= BACK_START && meanD <= BACK_END) {
      accum.backWidths.push(width);
      accum.midSpreads.push(maxD - minD);
      accum.midSteps += 1;
      if (minO - MIN_RAIL < 6) accum.railSteps += 1;
    } else if (meanD > BACK_END && meanD <= BEND_END) {
      accum.bendWidths.push(width);
    }
    if (maxD >= FINAL_150_START && maxD <= FINISH) accum.finalWidths.push(width);
  }

  accum.crossings.push(raceCrossings);
  const meanTravel = travel.reduce((a, b) => a + b, 0) / 8;
  const varTravel = travel.reduce((a, b) => a + (b - meanTravel) ** 2, 0) / 8;
  accum.travelCVs.push(meanTravel > 0 ? Math.sqrt(varTravel) / meanTravel : 0);
  accum.pairCorrs.push(averagePairCorrelation(dOffSeries));
}

it('produces realistic pack dynamics, rail hugging, crossings, and stretch fan-out', () => {
  const accum: RealismAccum = {
    crossings: [],
    backWidths: [],
    bendWidths: [],
    finalWidths: [],
    midSpreads: [],
    travelCVs: [],
    pairCorrs: [],
    midSteps: 0,
    railSteps: 0,
    initWidthSum: 0,
  };

  for (let k = 0; k < SAMPLE_COUNT; k += 1) {
    measureRace(42000 + k * 7919, accum);
  }

  const avgInitWidth = accum.initWidthSum / SAMPLE_COUNT;
  const avgCrossings = accum.crossings.reduce((a, b) => a + b, 0) / SAMPLE_COUNT;
  const minCrossings = Math.min(...accum.crossings);
  const backMed = median(accum.backWidths);
  const bendMed = median(accum.bendWidths);
  const finalMed = median(accum.finalWidths);
  const spreadMed = median(accum.midSpreads);
  const railShare = accum.midSteps > 0 ? accum.railSteps / accum.midSteps : 0;
  const avgCorr = accum.pairCorrs.reduce((a, b) => a + b, 0) / SAMPLE_COUNT;
  const avgTravelCV = accum.travelCVs.reduce((a, b) => a + b, 0) / SAMPLE_COUNT;

  expect(avgCrossings).toBeGreaterThanOrEqual(8);
  expect(minCrossings).toBeGreaterThanOrEqual(2);
  expect(backMed).toBeLessThan(avgInitWidth * 0.6);
  expect(bendMed).toBeLessThan(avgInitWidth * 0.6);
  expect(finalMed).toBeGreaterThanOrEqual(bendMed * 1.25);
  expect(railShare).toBeGreaterThanOrEqual(0.8);
  expect(spreadMed).toBeGreaterThanOrEqual(130);
  expect(spreadMed).toBeLessThanOrEqual(320);
  expect(avgCorr).toBeLessThan(0.5);
  expect(avgTravelCV).toBeGreaterThan(0.08);
});
