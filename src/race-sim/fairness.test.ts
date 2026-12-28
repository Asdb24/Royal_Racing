import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { expect, it } from 'vitest';
import { RECORD_STRIDE, type FairnessTestInput, type FairnessTestResult } from './fairness-worker';

/**
 * CUPED sample-size & statistical power derivation (FIXED_DT = 1/60):
 * - Runner attributes [base, early, kick, isFront, isCloser] are assigned independently
 *   of starting gate via Fisher-Yates shuffle.
 * - Regressing centered finish rank (rank - (n + 1) / 2) on those 5 covariates explains
 *   R^2 ≈ 0.62 of rank variance on Round 5 (≈ 0.81 on Round 4).
 * - On M = 1,600 races (n = 8), covariate-adjusted per-race slope SE ≈ 0.0055 (cluster-valid
 *   exact sample SE across independent races). Against Round 4 biased slope beta = +0.02086
 *   (where R^2 ≈ 0.81 gives SE ≈ 0.0039), E[t] ≈ +4.60 vs threshold 2.576
 *   (alpha = 0.01, >95% power, <1% false-positive rate).
 * - Multi-df race-centered CUPED omnibus Q = ((n-1)/n) * sum_g (M * m_g^2 / v_g) uses exact
 *   zero-sum per-race residuals e_{k,g} = r_{k,g} - rBar_k so Q ~ chi^2_{n-1} asymptotically
 *   without variance inflation, catching U-shapes, inverted-Us, or single-gate dips missed by
 *   linear slope tests (1% critical: 18.48 for n=8, 13.28 for n=5).
 * - A parallel n = 5 batch (M = 600, 1 worker) shares the 4-worker budget with n = 8 (3 workers)
 *   so total vitest runtime stays comfortably under 15s.
 */
const T_LIMIT_01 = 2.576;
const CHI2_CRIT_01_8 = 18.48;
const CHI2_CRIT_01_5 = 13.28;
const COVARIATES = 5;

function spawnSlice(input: FairnessTestInput): Promise<FairnessTestResult> {
  const url = new URL('./fairness-worker.ts', import.meta.url);
  return new Promise((resolve, reject) => {
    const worker = new Worker(url, {
      execArgv: ['--import', 'tsx'],
      workerData: input,
    });
    worker.once('message', (msg: FairnessTestResult) => resolve(msg));
    worker.once('error', reject);
    worker.once('exit', (code) => {
      if (code !== 0) reject(new Error(`fairness-worker exited with code ${code}`));
    });
  });
}

function solveLinearSystem(matrix: Float64Array[], rhs: Float64Array): Float64Array {
  const p = rhs.length;
  const aug = matrix.map((row, i) => {
    const out = new Float64Array(p + 1);
    out.set(row, 0);
    out[p] = rhs[i] ?? 0;
    return out;
  });
  for (let i = 0; i < p; i += 1) {
    const pivotRow = aug[i];
    if (!pivotRow) continue;
    const pivot = pivotRow[i] ?? 1;
    for (let j = i; j <= p; j += 1) pivotRow[j] = (pivotRow[j] ?? 0) / pivot;
    for (let r = 0; r < p; r += 1) {
      if (r === i) continue;
      const row = aug[r];
      if (!row) continue;
      const factor = row[i] ?? 0;
      for (let j = i; j <= p; j += 1) {
        row[j] = (row[j] ?? 0) - factor * (pivotRow[j] ?? 0);
      }
    }
  }
  return Float64Array.from({ length: p }, (_, i) => aug[i]?.[p] ?? 0);
}

function fitCovariateBeta(
  records: Float64Array,
  totalRows: number,
  runners: number,
): { beta: Float64Array; means: Float64Array } {
  const means = new Float64Array(COVARIATES);
  for (let row = 0; row < totalRows; row += 1) {
    const baseOff = row * RECORD_STRIDE + 3;
    for (let j = 0; j < COVARIATES; j += 1) {
      means[j] = (means[j] ?? 0) + (records[baseOff + j] ?? 0);
    }
  }
  for (let j = 0; j < COVARIATES; j += 1) means[j] = (means[j] ?? 0) / totalRows;

  const xtx = Array.from({ length: COVARIATES }, () => new Float64Array(COVARIATES));
  const xty = new Float64Array(COVARIATES);
  const x = new Float64Array(COVARIATES);
  const meanRank = (runners + 1) / 2;
  for (let row = 0; row < totalRows; row += 1) {
    const recOff = row * RECORD_STRIDE;
    const y = (records[recOff + 2] ?? 0) - meanRank;
    for (let j = 0; j < COVARIATES; j += 1) {
      x[j] = (records[recOff + 3 + j] ?? 0) - (means[j] ?? 0);
    }
    for (let i = 0; i < COVARIATES; i += 1) {
      const xi = x[i] ?? 0;
      xty[i] = (xty[i] ?? 0) + xi * y;
      const targetRow = xtx[i];
      if (!targetRow) continue;
      for (let j = 0; j < COVARIATES; j += 1) {
        targetRow[j] = (targetRow[j] ?? 0) + xi * (x[j] ?? 0);
      }
    }
  }
  return { beta: solveLinearSystem(xtx, xty), means };
}

function tStat(values: Float64Array): number {
  const m = values.length;
  let sum = 0;
  for (let i = 0; i < m; i += 1) sum += values[i] ?? 0;
  const mean = sum / m;
  let ss = 0;
  for (let i = 0; i < m; i += 1) {
    const d = (values[i] ?? 0) - mean;
    ss += d * d;
  }
  const se = Math.sqrt(ss / (m - 1) / m);
  return se > 0 ? mean / se : 0;
}

function computeCupedMetrics(
  records: Float64Array,
  races: number,
  runners: number,
): { gateT: number; saddleT: number; gateQ: number } {
  const { beta, means } = fitCovariateBeta(records, races * runners, runners);
  const meanIdx = (runners - 1) / 2;
  const meanRank = (runners + 1) / 2;
  const denom = (runners * (runners * runners - 1)) / 12;
  const gateSlopes = new Float64Array(races);
  const saddleSlopes = new Float64Array(races);
  const gateSums = new Float64Array(runners);
  const gateSqSums = new Float64Array(runners);
  const raceResids = new Float64Array(runners);
  const raceGates = new Int32Array(runners);

  for (let k = 0; k < races; k += 1) {
    let gCross = 0;
    let sCross = 0;
    let rBar = 0;
    for (let pos = 0; pos < runners; pos += 1) {
      const off = (k * runners + pos) * RECORD_STRIDE;
      const gate = Math.round(records[off] ?? 0);
      const saddle = records[off + 1] ?? 0;
      const rankC = (records[off + 2] ?? 0) - meanRank;
      let pred = 0;
      for (let j = 0; j < COVARIATES; j += 1) {
        pred += (beta[j] ?? 0) * ((records[off + 3 + j] ?? 0) - (means[j] ?? 0));
      }
      const resid = rankC - pred;
      gCross += (gate - meanIdx) * resid;
      sCross += (saddle - meanIdx) * resid;
      raceResids[pos] = resid;
      raceGates[pos] = gate;
      rBar += resid;
    }
    rBar /= runners;
    for (let pos = 0; pos < runners; pos += 1) {
      const gate = raceGates[pos] ?? 0;
      const e = (raceResids[pos] ?? 0) - rBar;
      gateSums[gate] = (gateSums[gate] ?? 0) + e;
      gateSqSums[gate] = (gateSqSums[gate] ?? 0) + e * e;
    }
    gateSlopes[k] = gCross / denom;
    saddleSlopes[k] = sCross / denom;
  }

  let qSum = 0;
  for (let g = 0; g < runners; g += 1) {
    const m = (gateSums[g] ?? 0) / races;
    const v = Math.max(1e-12, ((gateSqSums[g] ?? 0) - races * m * m) / (races - 1));
    qSum += (races * m * m) / v;
  }
  return {
    gateT: tStat(gateSlopes),
    saddleT: tStat(saddleSlopes),
    gateQ: ((runners - 1) / runners) * qSum,
  };
}

function mergeResults(parts: readonly FairnessTestResult[]) {
  let races = 0;
  let leadChanges3sSum = 0;
  let late25Dist = 0;
  let late25Time = 0;
  let halfWinDist = 0;
  let halfWinTime = 0;
  let lastTimeSum = 0;
  let in28to32Count = 0;
  let firstIn28to32Count = 0;
  let out25to45Count = 0;
  let totalLen = 0;
  for (const p of parts) {
    races += p.races;
    leadChanges3sSum += p.leadChanges3sSum;
    late25Dist += p.late25Dist;
    late25Time += p.late25Time;
    halfWinDist += p.halfWinDist;
    halfWinTime += p.halfWinTime;
    lastTimeSum += p.lastTimeSum;
    in28to32Count += p.in28to32Count;
    firstIn28to32Count += p.firstIn28to32Count;
    out25to45Count += p.out25to45Count;
    totalLen += p.records.length;
  }
  const records = new Float64Array(totalLen);
  let cursor = 0;
  for (const p of parts) {
    records.set(p.records, cursor);
    cursor += p.records.length;
  }
  return {
    races,
    leadChanges3sSum,
    late25Dist,
    late25Time,
    halfWinDist,
    halfWinTime,
    lastTimeSum,
    in28to32Count,
    firstIn28to32Count,
    out25to45Count,
    records,
  };
}

async function runBatch(
  sampleRaces: number,
  runners: number,
  seedBase: number,
  seedStep: number,
  maxWorkers: number,
) {
  const workers = Math.min(maxWorkers, Math.max(1, os.cpus().length - 4));
  const base = Math.floor(sampleRaces / workers);
  const rem = sampleRaces % workers;
  const jobs: Promise<FairnessTestResult>[] = [];
  let offset = 0;
  for (let w = 0; w < workers; w += 1) {
    const count = base + (w < rem ? 1 : 0);
    jobs.push(spawnSlice({ seedBase, seedStep, startIndex: offset, count, runners }));
    offset += count;
  }
  return mergeResults(await Promise.all(jobs));
}

it('shows no CUPED gate/saddle bias (8 and 5 runners) and hits drama/duration targets', async () => {
  const [r8, r5] = await Promise.all([
    runBatch(1600, 8, 700000, 7919, 3),
    runBatch(600, 5, 900000, 7919, 1),
  ]);
  const m8 = computeCupedMetrics(r8.records, r8.races, 8);
  const m5 = computeCupedMetrics(r5.records, r5.races, 5);

  expect(Math.abs(m8.gateT), `n=8 CUPED gate slope t=${m8.gateT.toFixed(3)}`).toBeLessThan(T_LIMIT_01);
  expect(Math.abs(m8.saddleT), `n=8 CUPED saddle slope t=${m8.saddleT.toFixed(3)}`).toBeLessThan(T_LIMIT_01);
  expect(m8.gateQ, `n=8 CUPED omnibus Q=${m8.gateQ.toFixed(2)}`).toBeLessThan(CHI2_CRIT_01_8);
  expect(Math.abs(m5.gateT), `n=5 CUPED gate slope t=${m5.gateT.toFixed(3)}`).toBeLessThan(T_LIMIT_01);
  expect(m5.gateQ, `n=5 CUPED omnibus Q=${m5.gateQ.toFixed(2)}`).toBeLessThan(CHI2_CRIT_01_5);

  expect(r8.leadChanges3sSum / r8.races).toBeGreaterThanOrEqual(3.0);
  expect(r8.late25Dist / r8.races).toBeGreaterThanOrEqual(0.4);
  expect(r8.late25Time / r8.races).toBeGreaterThanOrEqual(0.4);
  expect(r8.halfWinDist / r8.races).toBeGreaterThanOrEqual(0.15);
  expect(r8.halfWinDist / r8.races).toBeLessThanOrEqual(0.35);
  expect(r8.halfWinTime / r8.races).toBeGreaterThanOrEqual(0.15);
  expect(r8.halfWinTime / r8.races).toBeLessThanOrEqual(0.35);
  expect(r8.lastTimeSum / r8.races).toBeGreaterThanOrEqual(29.0);
  expect(r8.lastTimeSum / r8.races).toBeLessThanOrEqual(31.5);
  expect(r8.in28to32Count / r8.races).toBeGreaterThanOrEqual(0.99);
  expect(r8.firstIn28to32Count / r8.races).toBeGreaterThanOrEqual(0.99);
  expect(r8.out25to45Count).toBe(0);
}, 14000);
