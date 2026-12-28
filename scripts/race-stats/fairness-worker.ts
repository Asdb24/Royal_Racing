import { parentPort, workerData } from 'node:worker_threads';
import { FINISH, FIXED_DT, createRace, stepRace, type RunningStyle } from '../../src/race-sim';

export type FairnessWorkerInput = {
  seedBase: number;
  seedStep: number;
  startIndex: number;
  count: number;
  runners: number;
};

export type FairnessAccum = {
  races: number;
  runners: number;
  saddleWins: number[];
  saddleRankSum: number[];
  saddleRankSqSum: number[];
  gateWins: number[];
  gateRankSum: number[];
  gateRankSqSum: number[];
  gateSlopeSum: number;
  gateSlopeSqSum: number;
  saddleSlopeSum: number;
  saddleSlopeSqSum: number;
  lastTimeSum: number;
  lastTimeSqSum: number;
  lastTimeMin: number;
  lastTimeMax: number;
  firstTimeSum: number;
  firstTimeSqSum: number;
  firstTimeMin: number;
  firstTimeMax: number;
  durationOut2545: number;
  durationOut2832: number;
  leadChanges3sSum: number;
  leadChanges3sSqSum: number;
  leadChanges3sMin: number;
  leadChanges3sMax: number;
  late25Dist: number;
  late25Time: number;
  halfWinDist: number;
  halfWinTime: number;
  styleCount: Record<RunningStyle, number>;
  styleWins: Record<RunningStyle, number>;
  styleRankSum: Record<RunningStyle, number>;
};

export function createFairnessAccum(runners: number): FairnessAccum {
  return {
    races: 0,
    runners,
    saddleWins: Array.from({ length: runners }, () => 0),
    saddleRankSum: Array.from({ length: runners }, () => 0),
    saddleRankSqSum: Array.from({ length: runners }, () => 0),
    gateWins: Array.from({ length: runners }, () => 0),
    gateRankSum: Array.from({ length: runners }, () => 0),
    gateRankSqSum: Array.from({ length: runners }, () => 0),
    gateSlopeSum: 0,
    gateSlopeSqSum: 0,
    saddleSlopeSum: 0,
    saddleSlopeSqSum: 0,
    lastTimeSum: 0,
    lastTimeSqSum: 0,
    lastTimeMin: Infinity,
    lastTimeMax: 0,
    firstTimeSum: 0,
    firstTimeSqSum: 0,
    firstTimeMin: Infinity,
    firstTimeMax: 0,
    durationOut2545: 0,
    durationOut2832: 0,
    leadChanges3sSum: 0,
    leadChanges3sSqSum: 0,
    leadChanges3sMin: Infinity,
    leadChanges3sMax: 0,
    late25Dist: 0,
    late25Time: 0,
    halfWinDist: 0,
    halfWinTime: 0,
    styleCount: { front: 0, stalker: 0, closer: 0 },
    styleWins: { front: 0, stalker: 0, closer: 0 },
    styleRankSum: { front: 0, stalker: 0, closer: 0 },
  };
}

function recordOrderMetrics(
  accum: FairnessAccum,
  runners: readonly { index: number; gate: number; style: RunningStyle }[],
  order: readonly number[],
): void {
  const n = runners.length;
  const meanIdx = (n - 1) / 2;
  const denom = (n * (n * n - 1)) / 12;
  let gateCross = 0;
  let saddleCross = 0;
  for (let pos = 0; pos < order.length; pos += 1) {
    const idx = order[pos];
    if (idx === undefined) continue;
    const r = runners[idx];
    if (!r) continue;
    const rank = pos + 1;
    accum.saddleRankSum[r.index] = (accum.saddleRankSum[r.index] ?? 0) + rank;
    accum.saddleRankSqSum[r.index] = (accum.saddleRankSqSum[r.index] ?? 0) + rank * rank;
    accum.gateRankSum[r.gate] = (accum.gateRankSum[r.gate] ?? 0) + rank;
    accum.gateRankSqSum[r.gate] = (accum.gateRankSqSum[r.gate] ?? 0) + rank * rank;
    accum.styleCount[r.style] += 1;
    accum.styleRankSum[r.style] += rank;
    if (pos === 0) {
      accum.saddleWins[r.index] = (accum.saddleWins[r.index] ?? 0) + 1;
      accum.gateWins[r.gate] = (accum.gateWins[r.gate] ?? 0) + 1;
      accum.styleWins[r.style] += 1;
    }
    const centeredRank = rank - (meanIdx + 1);
    gateCross += (r.gate - meanIdx) * centeredRank;
    saddleCross += (r.index - meanIdx) * centeredRank;
  }
  const gSlope = denom > 0 ? gateCross / denom : 0;
  const sSlope = denom > 0 ? saddleCross / denom : 0;
  accum.gateSlopeSum += gSlope;
  accum.gateSlopeSqSum += gSlope * gSlope;
  accum.saddleSlopeSum += sSlope;
  accum.saddleSlopeSqSum += sSlope * sSlope;
}

function recordTimeMetrics(accum: FairnessAccum, firstT: number, lastT: number, finished: boolean): void {
  accum.lastTimeSum += lastT;
  accum.lastTimeSqSum += lastT * lastT;
  accum.lastTimeMin = Math.min(accum.lastTimeMin, lastT);
  accum.lastTimeMax = Math.max(accum.lastTimeMax, lastT);
  accum.firstTimeSum += firstT;
  accum.firstTimeSqSum += firstT * firstT;
  accum.firstTimeMin = Math.min(accum.firstTimeMin, firstT);
  accum.firstTimeMax = Math.max(accum.firstTimeMax, firstT);
  if (!finished || lastT <= 25 || lastT >= 45) accum.durationOut2545 += 1;
  if (!finished || lastT < 28 || lastT > 32) accum.durationOut2832 += 1;
}

function simulateFairnessRace(accum: FairnessAccum, seed: number, runners: number): void {
  const state = createRace(seed, runners);
  let prevLeader3s = -1;
  let raceLc3s = 0;
  let firstFinishTime = -1;
  let hadLateDist = false;
  let halfLeaderDist = -1;
  const leaderHist: number[] = [];
  const timeHist: number[] = [];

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
    leaderHist.push(leader);
    timeHist.push(state.time);
    if (halfLeaderDist < 0 && maxD >= FINISH * 0.5) halfLeaderDist = leader;
    if (state.time >= 3) {
      if (prevLeader3s >= 0 && leader !== prevLeader3s) {
        raceLc3s += 1;
        if (maxD >= FINISH * 0.75) hadLateDist = true;
      }
      prevLeader3s = leader;
    }
  }

  accum.races += 1;
  const effectiveFirst = firstFinishTime >= 0 ? firstFinishTime : state.time;
  recordTimeMetrics(accum, effectiveFirst, state.time, state.phase === 'finished');
  accum.leadChanges3sSum += raceLc3s;
  accum.leadChanges3sSqSum += raceLc3s * raceLc3s;
  accum.leadChanges3sMin = Math.min(accum.leadChanges3sMin, raceLc3s);
  accum.leadChanges3sMax = Math.max(accum.leadChanges3sMax, raceLc3s);
  if (hadLateDist) accum.late25Dist += 1;

  const winner = state.order[0] ?? -1;
  if (halfLeaderDist === winner) accum.halfWinDist += 1;

  let halfLeaderTime = -1;
  let prevLateTime = -1;
  let hadLateTime = false;
  for (let i = 0; i < timeHist.length; i += 1) {
    const t = timeHist[i] ?? 0;
    const l = leaderHist[i] ?? -1;
    if (halfLeaderTime < 0 && t >= effectiveFirst * 0.5) halfLeaderTime = l;
    if (t >= effectiveFirst * 0.75) {
      if (prevLateTime >= 0 && l !== prevLateTime) hadLateTime = true;
      prevLateTime = l;
    }
  }
  if (halfLeaderTime === winner) accum.halfWinTime += 1;
  if (hadLateTime) accum.late25Time += 1;
  recordOrderMetrics(accum, state.runners, state.order);
}

export function runFairnessSlice(input: FairnessWorkerInput): FairnessAccum {
  const accum = createFairnessAccum(input.runners);
  for (let i = 0; i < input.count; i += 1) {
    simulateFairnessRace(accum, input.seedBase + (input.startIndex + i) * input.seedStep, input.runners);
  }
  return accum;
}

if (parentPort && workerData) {
  const result = runFairnessSlice(workerData as FairnessWorkerInput);
  parentPort.postMessage(result);
}
