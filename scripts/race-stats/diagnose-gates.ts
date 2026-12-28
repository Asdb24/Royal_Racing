import os from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { FINISH, FIXED_DT, RADIUS, createRace, stepRace, trackPoint } from '../../src/race-sim';

const CHECKPOINTS = [0.1, 0.25, 0.5, 0.75] as const;
const CP_LABELS = ['10%', '25%', '50%', '75%', '1stFin'] as const;

type WorkerInput = { seedBase: number; seedStep: number; start: number; count: number; runners: number };
type DiagAccum = {
  races: number;
  runners: number;
  wins: number[];
  rankSum: number[];
  distSum: number[][];
  offSum: number[][];
  blkSteps: number[][];
  decelSteps: number[][];
  bendExp: number[][];
  arcExcess: number[][];
};

function makeAccum(runners: number): DiagAccum {
  const z = () => Array.from({ length: runners }, () => 0);
  return {
    races: 0,
    runners,
    wins: z(),
    rankSum: z(),
    distSum: CP_LABELS.map(z),
    offSum: CP_LABELS.map(z),
    blkSteps: CP_LABELS.map(z),
    decelSteps: CP_LABELS.map(z),
    bendExp: CP_LABELS.map(z),
    arcExcess: CP_LABELS.map(z),
  };
}

function addCell(matrix: number[][], cp: number, g: number, delta: number): void {
  const row = matrix[cp];
  if (row) row[g] = (row[g] ?? 0) + delta;
}

function recordCheckpoint(
  accum: DiagAccum,
  cp: number,
  state: ReturnType<typeof createRace>,
  cumBlk: readonly number[],
  cumDecel: readonly number[],
  cumBend: readonly number[],
  cumArc: readonly number[],
): void {
  for (const r of state.runners) {
    const g = r.gate;
    addCell(accum.distSum, cp, g, r.distance);
    addCell(accum.offSum, cp, g, r.offset);
    addCell(accum.blkSteps, cp, g, cumBlk[g] ?? 0);
    addCell(accum.decelSteps, cp, g, cumDecel[g] ?? 0);
    addCell(accum.bendExp, cp, g, cumBend[g] ?? 0);
    addCell(accum.arcExcess, cp, g, cumArc[g] ?? 0);
  }
}

function runDiagSlice(input: WorkerInput): DiagAccum {
  const accum = makeAccum(input.runners);
  for (let k = 0; k < input.count; k += 1) {
    const state = createRace(input.seedBase + (input.start + k) * input.seedStep, input.runners);
    const done = CP_LABELS.map(() => false);
    const cumBlk = Array.from({ length: input.runners }, () => 0);
    const cumDecel = Array.from({ length: input.runners }, () => 0);
    const cumBend = Array.from({ length: input.runners }, () => 0);
    const cumArc = Array.from({ length: input.runners }, () => 0);
    for (let s = 0; s < 6000 && state.phase !== 'finished'; s += 1) {
      stepRace(state, FIXED_DT);
      if (state.phase === 'gate') continue;
      let sumD = 0;
      for (const r of state.runners) {
        sumD += r.distance;
        if (r.finished) continue;
        const g = r.gate;
        if (trackPoint(r.prevDistance, r.prevOffset).bend) {
          cumBend[g] = (cumBend[g] ?? 0) + (r.prevOffset + 20) * FIXED_DT;
          cumArc[g] = (cumArc[g] ?? 0) + (r.prevOffset / (RADIUS + r.prevOffset)) * (r.distance - r.prevDistance);
        }
        if (state.time > 2.5 && r.speed < r.prevSpeed - 0.15) cumDecel[g] = (cumDecel[g] ?? 0) + 1;
        for (const o of state.runners) {
          if (o.index === r.index) continue;
          const ds = o.distance - r.distance;
          if (ds > 0 && ds < 42 && Math.abs(o.offset - r.offset) < 8.55) {
            cumBlk[g] = (cumBlk[g] ?? 0) + 1;
            break;
          }
        }
      }
      const meanD = sumD / input.runners;
      for (let c = 0; c < CHECKPOINTS.length; c += 1) {
        if (!done[c] && meanD >= FINISH * (CHECKPOINTS[c] ?? 1)) {
          done[c] = true;
          recordCheckpoint(accum, c, state, cumBlk, cumDecel, cumBend, cumArc);
        }
      }
      if (!done[4] && state.order.length > 0) {
        done[4] = true;
        recordCheckpoint(accum, 4, state, cumBlk, cumDecel, cumBend, cumArc);
      }
    }
    accum.races += 1;
    for (let pos = 0; pos < state.order.length; pos += 1) {
      const idx = state.order[pos];
      if (idx === undefined) continue;
      const r = state.runners[idx];
      if (!r) continue;
      accum.rankSum[r.gate] = (accum.rankSum[r.gate] ?? 0) + pos + 1;
      if (pos === 0) accum.wins[r.gate] = (accum.wins[r.gate] ?? 0) + 1;
    }
  }
  return accum;
}

function merge(parts: readonly DiagAccum[], runners: number): DiagAccum {
  const out = makeAccum(runners);
  for (const a of parts) {
    out.races += a.races;
    for (let g = 0; g < runners; g += 1) {
      out.wins[g] = (out.wins[g] ?? 0) + (a.wins[g] ?? 0);
      out.rankSum[g] = (out.rankSum[g] ?? 0) + (a.rankSum[g] ?? 0);
      for (let c = 0; c < CP_LABELS.length; c += 1) {
        addCell(out.distSum, c, g, a.distSum[c]?.[g] ?? 0);
        addCell(out.offSum, c, g, a.offSum[c]?.[g] ?? 0);
        addCell(out.blkSteps, c, g, a.blkSteps[c]?.[g] ?? 0);
        addCell(out.decelSteps, c, g, a.decelSteps[c]?.[g] ?? 0);
        addCell(out.bendExp, c, g, a.bendExp[c]?.[g] ?? 0);
        addCell(out.arcExcess, c, g, a.arcExcess[c]?.[g] ?? 0);
      }
    }
  }
  return out;
}

function printReport(a: DiagAccum, elapsedMs: number): void {
  const n = a.races;
  console.log(`=== Gate Diagnostic (${n} races, ${a.runners} runners, ${elapsedMs}ms) ===`);
  console.log('Gate | Win%  | AvgRank');
  for (let g = 0; g < a.runners; g += 1) {
    console.log(`${String(g + 1).padStart(4)} | ${(((a.wins[g] ?? 0) / n) * 100).toFixed(2).padStart(5)} | ${((a.rankSum[g] ?? 0) / n).toFixed(4)}`);
  }
  for (let c = 0; c < CP_LABELS.length; c += 1) {
    const meanDist = (a.distSum[c] ?? []).reduce((s, v) => s + v, 0) / (a.runners * n);
    console.log(`\n--- Checkpoint ${CP_LABELS[c]} (meanDist=${meanDist.toFixed(1)}) ---`);
    console.log('Gate |  dDist | avgOff | blkSteps | decelSteps | bendExp(s*u) | arcExcess(u)');
    for (let g = 0; g < a.runners; g += 1) {
      const dd = (a.distSum[c]![g] ?? 0) / n - meanDist;
      const off = (a.offSum[c]![g] ?? 0) / n;
      const blk = (a.blkSteps[c]![g] ?? 0) / n;
      const dec = (a.decelSteps[c]![g] ?? 0) / n;
      const bnd = (a.bendExp[c]![g] ?? 0) / n;
      const arc = (a.arcExcess[c]![g] ?? 0) / n;
      console.log(
        `${String(g + 1).padStart(4)} | ${dd.toFixed(2).padStart(6)} | ${off.toFixed(2).padStart(6)} | ${blk.toFixed(1).padStart(8)} | ${dec.toFixed(1).padStart(10)} | ${bnd.toFixed(1).padStart(12)} | ${arc.toFixed(2).padStart(12)}`,
      );
    }
  }
}

function flagInt(name: string, fallback: number): number {
  const prefix = `--${name}=`;
  const raw = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return raw ? Number.parseInt(raw.slice(prefix.length), 10) : fallback;
}

async function main(): Promise<void> {
  const races = flagInt('races', 10000);
  const runners = flagInt('runners', 8);
  const seedBase = flagInt('seed-base', 300000);
  const seedStep = flagInt('seed-step', 7919);
  const workers = Math.max(1, Math.min(flagInt('workers', Math.min(12, os.cpus().length - 1)), Math.floor(races / 100) || 1));
  const t0 = Date.now();
  const base = Math.floor(races / workers);
  const rem = races % workers;
  const url = new URL('./diagnose-gates.ts', import.meta.url);
  let off = 0;
  const jobs: Promise<DiagAccum>[] = [];
  for (let w = 0; w < workers; w += 1) {
    const count = base + (w < rem ? 1 : 0);
    jobs.push(new Promise((resolve, reject) => {
      const wk = new Worker(url, { execArgv: ['--import', 'tsx'], workerData: { seedBase, seedStep, start: off, count, runners } });
      wk.once('message', (msg: DiagAccum) => resolve(msg));
      wk.once('error', reject);
    }));
    off += count;
  }
  const merged = merge(await Promise.all(jobs), runners);
  printReport(merged, Date.now() - t0);
}

if (isMainThread) {
  void main();
} else if (parentPort && workerData) {
  parentPort.postMessage(runDiagSlice(workerData as WorkerInput));
}
