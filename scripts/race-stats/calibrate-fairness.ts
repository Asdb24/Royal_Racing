import os from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { FIXED_DT, createRace, stepRace, trackPoint } from '../../src/race-sim';

type SliceInput = {
  seedBase: number;
  seedStep: number;
  start: number;
  count: number;
  runners: number;
};

type SliceOutput = {
  races: number;
  runners: number;
  winCount: number[];
  rankSum: number[];
  bendExpSum: number[];
  distSum: number[];
  slopeSum: number;
  slopeSqSum: number;
  covSum: number[];
  covSqSum: number[];
  slopeCovSum: number[];
};

// Nominal cruising speed (units/s) used to convert distance bias into drag factor.
const NOMINAL_SPEED = 93;
const COVARIATES = 5;

function featureSlope(vals: readonly number[], gates: readonly number[]): number {
  const n = vals.length;
  const meanG = (n - 1) / 2;
  const denom = (n * (n * n - 1)) / 12;
  let meanV = 0;
  for (let i = 0; i < n; i += 1) meanV += vals[i] ?? 0;
  meanV /= n;
  let num = 0;
  for (let i = 0; i < n; i += 1) num += ((gates[i] ?? 0) - meanG) * ((vals[i] ?? 0) - meanV);
  return num / denom;
}

function accumulateCupedRow(
  runners: readonly { gate: number; base: number; early: number; kick: number; style: string }[],
  order: readonly number[],
  gates: readonly number[],
  out: SliceOutput,
): void {
  const n = runners.length;
  const ranks = Array.from({ length: n }, () => 0);
  for (let pos = 0; pos < order.length; pos += 1) {
    const idx = order[pos];
    if (idx === undefined) continue;
    ranks[idx] = pos + 1;
    const r = runners[idx];
    if (!r) continue;
    out.rankSum[r.gate] = (out.rankSum[r.gate] ?? 0) + pos + 1;
    if (pos === 0) out.winCount[r.gate] = (out.winCount[r.gate] ?? 0) + 1;
  }
  const y = featureSlope(ranks, gates);
  out.slopeSum += y;
  out.slopeSqSum += y * y;
  const xs = [
    featureSlope(runners.map((r) => r.base), gates),
    featureSlope(runners.map((r) => r.early), gates),
    featureSlope(runners.map((r) => r.kick), gates),
    featureSlope(runners.map((r) => (r.style === 'front' ? 1 : 0)), gates),
    featureSlope(runners.map((r) => (r.style === 'closer' ? 1 : 0)), gates),
  ];
  for (let j = 0; j < COVARIATES; j += 1) {
    const x = xs[j] ?? 0;
    out.covSum[j] = (out.covSum[j] ?? 0) + x;
    out.covSqSum[j] = (out.covSqSum[j] ?? 0) + x * x;
    out.slopeCovSum[j] = (out.slopeCovSum[j] ?? 0) + y * x;
  }
}

function smooth01(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t * t * (3 - 2 * t);
}

function recordBendExposure(
  runners: readonly { gate: number; prevDistance: number; prevOffset: number; finished: boolean; stretchLane: number | null }[],
  bendExpSum: number[],
): void {
  const n = runners.length;
  let offsetSum = 0;
  let leadDist = -Infinity;
  for (const r of runners) {
    offsetSum += r.prevOffset;
    if (r.prevDistance > leadDist) leadDist = r.prevDistance;
  }
  const meanOffset = offsetSum / n;
  let varOff = 0;
  for (const r of runners) {
    const d = r.prevOffset - meanOffset;
    varOff += d * d;
  }
  const packLatStd = Math.max(4, Math.sqrt(varOff / n));
  for (const r of runners) {
    if (r.finished || r.stretchLane !== null) continue;
    if (!trackPoint(r.prevDistance, r.prevOffset).bend) continue;
    const w = smooth01((leadDist - r.prevDistance) / 45);
    bendExpSum[r.gate] = (bendExpSum[r.gate] ?? 0) + w * ((r.prevOffset - meanOffset) / packLatStd) * FIXED_DT;
  }
}

function runSlice(input: SliceInput): SliceOutput {
  const n = input.runners;
  const out: SliceOutput = {
    races: input.count,
    runners: n,
    winCount: Array.from({ length: n }, () => 0),
    rankSum: Array.from({ length: n }, () => 0),
    bendExpSum: Array.from({ length: n }, () => 0),
    distSum: Array.from({ length: n }, () => 0),
    slopeSum: 0,
    slopeSqSum: 0,
    covSum: Array.from({ length: COVARIATES }, () => 0),
    covSqSum: Array.from({ length: COVARIATES }, () => 0),
    slopeCovSum: Array.from({ length: COVARIATES }, () => 0),
  };

  for (let k = 0; k < input.count; k += 1) {
    const state = createRace(input.seedBase + (input.start + k) * input.seedStep, n);
    let recordedDist = false;
    while (state.phase !== 'finished') {
      stepRace(state, FIXED_DT);
      if (state.phase !== 'run') continue;
      recordBendExposure(state.runners, out.bendExpSum);
      if (!recordedDist && state.order.length > 0) {
        recordedDist = true;
        for (const r of state.runners) out.distSum[r.gate] = (out.distSum[r.gate] ?? 0) + r.distance;
      }
    }
    accumulateCupedRow(state.runners, state.order, state.runners.map((r) => r.gate), out);
  }
  return out;
}

function olsSlope(ys: readonly number[]): number {
  const n = ys.length;
  const meanX = (n - 1) / 2;
  const meanY = ys.reduce((s, v) => s + v, 0) / n;
  const denom = (n * (n * n - 1)) / 12;
  let num = 0;
  for (let i = 0; i < n; i += 1) num += (i - meanX) * ((ys[i] ?? 0) - meanY);
  return denom > 0 ? num / denom : 0;
}

function cupedStats(parts: readonly SliceOutput[], races: number): { mean: number; t: number } {
  const yMean = parts.reduce((s, p) => s + p.slopeSum, 0) / races;
  const yVar = Math.max(0, parts.reduce((s, p) => s + p.slopeSqSum, 0) / races - yMean * yMean);
  let adjMean = yMean;
  let resVar = yVar;
  for (let j = 0; j < COVARIATES; j += 1) {
    const xMean = parts.reduce((s, p) => s + (p.covSum[j] ?? 0), 0) / races;
    const xVar = Math.max(1e-12, parts.reduce((s, p) => s + (p.covSqSum[j] ?? 0), 0) / races - xMean * xMean);
    const covYX = parts.reduce((s, p) => s + (p.slopeCovSum[j] ?? 0), 0) / races - yMean * xMean;
    const beta = covYX / xVar;
    adjMean -= beta * xMean;
    resVar -= beta * covYX;
  }
  const se = Math.sqrt(Math.max(1e-12, resVar) / races);
  return { mean: adjMean, t: adjMean / se };
}

async function measureFieldSize(
  runners: number,
  races: number,
  seedBase: number,
  workers: number,
): Promise<void> {
  const url = new URL('./calibrate-fairness.ts', import.meta.url);
  const base = Math.floor(races / workers);
  const rem = races % workers;
  let offset = 0;
  const jobs: Promise<SliceOutput>[] = [];
  for (let w = 0; w < workers; w += 1) {
    const count = base + (w < rem ? 1 : 0);
    jobs.push(
      new Promise((resolve, reject) => {
        const wk = new Worker(url, {
          execArgv: ['--import', 'tsx'],
          workerData: { seedBase, seedStep: 7919, start: offset, count, runners },
        });
        wk.once('message', (msg: SliceOutput) => resolve(msg));
        wk.once('error', reject);
      }),
    );
    offset += count;
  }
  const parts = await Promise.all(jobs);
  const wins = Array.from({ length: runners }, (_, g) => parts.reduce((s, p) => s + (p.winCount[g] ?? 0), 0));
  const expected = races / runners;
  const gateChi2 = wins.reduce((s, w) => s + ((w - expected) ** 2) / expected, 0);
  const avgRank = Array.from({ length: runners }, (_, g) => parts.reduce((s, p) => s + (p.rankSum[g] ?? 0), 0) / races);
  const avgBend = Array.from({ length: runners }, (_, g) => parts.reduce((s, p) => s + (p.bendExpSum[g] ?? 0), 0) / races);
  const avgDist = Array.from({ length: runners }, (_, g) => parts.reduce((s, p) => s + (p.distSum[g] ?? 0), 0) / races);
  const bendSlope = olsSlope(avgBend);
  const distSlope = olsSlope(avgDist);
  const residualK = bendSlope !== 0 ? distSlope / (NOMINAL_SPEED * bendSlope) : 0;
  const cuped = cupedStats(parts, races);
  const winPcts = wins.map((w) => ((w / races) * 100).toFixed(2)).join(', ');
  const rankStr = avgRank.map((r) => r.toFixed(3)).join(', ');
  console.log(
    `n=${runners} | chi2=${gateChi2.toFixed(2)} | cupedSlope=${cuped.mean.toFixed(5)} (t=${cuped.t.toFixed(2)}) | distSlope=${distSlope.toFixed(3)} | bendSlope=${bendSlope.toFixed(1)} | resK=${residualK.toFixed(6)}`,
  );
  console.log(`    win%: [${winPcts}] | avgRank: [${rankStr}]`);
}

async function main(): Promise<void> {
  const races = Number(process.argv[2] ?? '10000');
  const workers = Math.max(1, Math.min(12, os.cpus().length - 1));
  console.log(`=== Signed Bend Arc-Drag Calibration (${races} races/size, ${workers} workers) ===`);
  for (const runners of [5, 6, 7, 8]) {
    await measureFieldSize(runners, races, 600000 + runners * 100000, workers);
  }
}

if (isMainThread) {
  void main();
} else if (parentPort && workerData) {
  parentPort.postMessage(runSlice(workerData as SliceInput));
}
