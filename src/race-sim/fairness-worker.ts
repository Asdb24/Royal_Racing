import { parentPort, workerData } from 'node:worker_threads';
import { FINISH, FIXED_DT, createRace, stepRace } from './index';

export const RECORD_STRIDE = 8;

export type FairnessTestInput = {
  seedBase: number;
  seedStep: number;
  startIndex: number;
  count: number;
  runners: number;
};

export type FairnessTestResult = {
  races: number;
  leadChanges3sSum: number;
  late25Dist: number;
  late25Time: number;
  halfWinDist: number;
  halfWinTime: number;
  lastTimeSum: number;
  in28to32Count: number;
  firstIn28to32Count: number;
  out25to45Count: number;
  records: Float64Array;
};

function evalTimeDrama(
  leaderHist: Int8Array,
  timeHist: Float64Array,
  histLen: number,
  effectiveFirst: number,
  winner: number,
): { halfWin: boolean; lateChange: boolean } {
  let halfLeaderTime = -1;
  let prevLateTime = -1;
  let lateChange = false;
  for (let i = 0; i < histLen; i += 1) {
    const t = timeHist[i] ?? 0;
    const l = leaderHist[i] ?? -1;
    if (halfLeaderTime < 0 && t >= effectiveFirst * 0.5) halfLeaderTime = l;
    if (t >= effectiveFirst * 0.75) {
      if (prevLateTime >= 0 && l !== prevLateTime) lateChange = true;
      prevLateTime = l;
    }
  }
  return { halfWin: halfLeaderTime === winner, lateChange };
}

function writeRunnerRecords(
  records: Float64Array,
  raceIdx: number,
  runners: readonly {
    index: number;
    gate: number;
    base: number;
    early: number;
    kick: number;
    style: string;
  }[],
  order: readonly number[],
): void {
  const n = runners.length;
  const raceOffset = raceIdx * n * RECORD_STRIDE;
  for (let pos = 0; pos < order.length; pos += 1) {
    const idx = order[pos];
    if (idx === undefined) continue;
    const r = runners[idx];
    if (!r) continue;
    const o = raceOffset + pos * RECORD_STRIDE;
    records[o] = r.gate;
    records[o + 1] = r.index;
    records[o + 2] = pos + 1;
    records[o + 3] = r.base;
    records[o + 4] = r.early;
    records[o + 5] = r.kick;
    records[o + 6] = r.style === 'front' ? 1 : 0;
    records[o + 7] = r.style === 'closer' ? 1 : 0;
  }
}

function simulateRace(
  seed: number,
  runners: number,
  raceIdx: number,
  out: FairnessTestResult,
  leaderHist: Int8Array,
  timeHist: Float64Array,
): void {
  const state = createRace(seed, runners);
  let prevLeader3s = -1;
  let raceLc3s = 0;
  let firstFinishTime = -1;
  let hadLateDist = false;
  let halfLeaderDist = -1;
  let histLen = 0;

  for (let step = 0; step < 6000 && state.phase !== 'finished'; step += 1) {
    stepRace(state, FIXED_DT);
    if (state.phase === 'gate') continue;
    if (firstFinishTime < 0 && state.order.length > 0) firstFinishTime = state.time;
    if (firstFinishTime >= 0) continue;

    let maxD = -Infinity;
    let leader = -1;
    for (const r of state.runners) {
      if (r.distance > maxD) {
        maxD = r.distance;
        leader = r.index;
      }
    }
    leaderHist[histLen] = leader;
    timeHist[histLen] = state.time;
    histLen += 1;
    if (halfLeaderDist < 0 && maxD >= FINISH * 0.5) halfLeaderDist = leader;
    if (state.time >= 3) {
      if (prevLeader3s >= 0 && leader !== prevLeader3s) {
        raceLc3s += 1;
        if (maxD >= FINISH * 0.75) hadLateDist = true;
      }
      prevLeader3s = leader;
    }
  }

  out.races += 1;
  out.lastTimeSum += state.time;
  if (state.time >= 28 && state.time <= 32) out.in28to32Count += 1;
  if (state.phase !== 'finished' || state.time <= 25 || state.time >= 45) out.out25to45Count += 1;
  out.leadChanges3sSum += raceLc3s;
  if (hadLateDist) out.late25Dist += 1;

  const winner = state.order[0] ?? -1;
  if (halfLeaderDist === winner) out.halfWinDist += 1;
  const effectiveFirst = firstFinishTime >= 0 ? firstFinishTime : state.time;
  if (effectiveFirst >= 28 && effectiveFirst <= 32) out.firstIn28to32Count += 1;
  const timeDrama = evalTimeDrama(leaderHist, timeHist, histLen, effectiveFirst, winner);
  if (timeDrama.halfWin) out.halfWinTime += 1;
  if (timeDrama.lateChange) out.late25Time += 1;
  writeRunnerRecords(out.records, raceIdx, state.runners, state.order);
}

export function runFairnessTestSlice(input: FairnessTestInput): FairnessTestResult {
  const out: FairnessTestResult = {
    races: 0,
    leadChanges3sSum: 0,
    late25Dist: 0,
    late25Time: 0,
    halfWinDist: 0,
    halfWinTime: 0,
    lastTimeSum: 0,
    in28to32Count: 0,
    firstIn28to32Count: 0,
    out25to45Count: 0,
    records: new Float64Array(input.count * input.runners * RECORD_STRIDE),
  };
  const leaderHist = new Int8Array(6000);
  const timeHist = new Float64Array(6000);
  for (let i = 0; i < input.count; i += 1) {
    simulateRace(
      input.seedBase + (input.startIndex + i) * input.seedStep,
      input.runners,
      i,
      out,
      leaderHist,
      timeHist,
    );
  }
  return out;
}

if (parentPort && workerData) {
  const result = runFairnessTestSlice(workerData as FairnessTestInput);
  parentPort.postMessage(result);
}
