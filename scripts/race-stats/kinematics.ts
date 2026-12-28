import { FIXED_DT, createRace, slowMotion, stepRace, type RaceState } from '../../src/race-sim';
import {
  collectKinematicsFailures,
  createSummary,
  printKinematicsSummary,
  recordViolation,
  type KinematicsSummary,
} from './kinematics-report';
import { isPermutation, type Config } from './stats';

type StepHistory = {
  prevOffset: number[];
  prevDist: number[];
  prevSpeed: number[];
  prevLatDelta: number[];
};

function inspectLateralMetrics(
  summary: KinematicsSummary,
  state: RaceState,
  seed: number,
  step: number,
  i: number,
  offset: number,
  pOff: number,
  pLatDelta: number,
): number {
  const info = `seed=${seed} t=${state.time.toFixed(2)}s phase=${state.phase} i=${i}`;
  summary.maxAbsOffset = Math.max(summary.maxAbsOffset, Math.abs(offset));
  const latDelta = offset - pOff;
  const absLatDelta = Math.abs(latDelta);
  summary.totalLatTravel += absLatDelta;
  if (absLatDelta > summary.maxLatDelta) {
    summary.maxLatDelta = absLatDelta;
    summary.maxLatDeltaInfo = info;
  }
  if (absLatDelta > 0.6) {
    summary.latDeltaOver06 += 1;
    recordViolation(summary, { kind: 'latDelta', seed, step, time: state.time, phase: state.phase, detail: `i=${i} dOff=${latDelta.toFixed(4)}` });
  }
  const latAccel = Math.abs(latDelta - pLatDelta);
  if (latAccel > summary.maxLatAccel) {
    summary.maxLatAccel = latAccel;
    summary.maxLatAccelInfo = info;
  }
  if (latAccel > 0.08) {
    summary.latAccelOver008 += 1;
    recordViolation(summary, { kind: 'latAccel', seed, step, time: state.time, phase: state.phase, detail: `i=${i} ddOff=${latAccel.toFixed(4)}` });
  }
  if (latDelta * pLatDelta < 0 && absLatDelta > 0.1 && Math.abs(pLatDelta) > 0.1) {
    summary.jitterCount += 1;
    recordViolation(summary, { kind: 'jitter', seed, step, time: state.time, phase: state.phase, detail: `i=${i} prev=${pLatDelta.toFixed(4)} cur=${latDelta.toFixed(4)}` });
  }
  return latDelta;
}

function inspectSpeedMetrics(
  summary: KinematicsSummary,
  state: RaceState,
  seed: number,
  step: number,
  i: number,
  speed: number,
  distance: number,
  pSpd: number,
  pDist: number,
): void {
  const spdDelta = Math.abs(speed - pSpd);
  if (spdDelta > summary.maxSpeedDelta) summary.maxSpeedDelta = spdDelta;
  if (spdDelta > 1.5) {
    summary.speedDeltaOver15 += 1;
    recordViolation(summary, { kind: 'speedDelta', seed, step, time: state.time, phase: state.phase, detail: `i=${i} dSpd=${spdDelta.toFixed(4)}` });
  }
  if (speed < 0 || distance < pDist) {
    summary.backwardCount += 1;
    recordViolation(summary, { kind: 'backward', seed, step, time: state.time, phase: state.phase, detail: `i=${i} speed=${speed.toFixed(4)} dDist=${(distance - pDist).toFixed(4)}` });
  }
}

function inspectRunnerStep(
  summary: KinematicsSummary,
  state: RaceState,
  seed: number,
  step: number,
  history: StepHistory,
): void {
  for (let i = 0; i < state.runners.length; i += 1) {
    const r = state.runners[i];
    if (!r) continue;
    if (
      !Number.isFinite(r.distance) ||
      !Number.isFinite(r.offset) ||
      !Number.isFinite(r.speed) ||
      !Number.isFinite(r.latVel) ||
      !Number.isFinite(r.gait)
    ) {
      summary.nonFiniteCount += 1;
    }
    const latDelta = inspectLateralMetrics(summary, state, seed, step, i, r.offset, history.prevOffset[i] ?? r.offset, history.prevLatDelta[i] ?? 0);
    inspectSpeedMetrics(summary, state, seed, step, i, r.speed, r.distance, history.prevSpeed[i] ?? r.speed, history.prevDist[i] ?? r.distance);
    history.prevOffset[i] = r.offset;
    history.prevDist[i] = r.distance;
    history.prevSpeed[i] = r.speed;
    history.prevLatDelta[i] = latDelta;
  }
}

function inspectPairs(summary: KinematicsSummary, state: RaceState, seed: number, step: number): void {
  const count = state.runners.length;
  for (let i = 0; i < count; i += 1) {
    const a = state.runners[i];
    if (!a) continue;
    for (let j = i + 1; j < count; j += 1) {
      const b = state.runners[j];
      if (!b) continue;
      summary.totalPairs += 1;
      const ds = Math.abs(a.distance - b.distance);
      const dl = Math.abs(a.offset - b.offset);
      const metric = Math.max(ds / 32, dl / 8);
      if (metric < summary.minOverlapMetric) {
        summary.minOverlapMetric = metric;
        summary.worstOverlapInfo = `seed=${seed} t=${state.time.toFixed(2)}s phase=${state.phase} pair=${i},${j} ds=${ds.toFixed(3)} dl=${dl.toFixed(3)}`;
      }
      if (ds < 32 && dl < 8) {
        summary.overlapTotal += 1;
        if (state.phase === 'finished') summary.overlapPostFinish += 1;
        recordViolation(summary, { kind: 'overlap', seed, step, time: state.time, phase: state.phase, detail: `pair=${i},${j} ds=${ds.toFixed(3)} dl=${dl.toFixed(3)}` });
      }
    }
  }
}

function simulateRace(summary: KinematicsSummary, seed: number, runners: number, postFinishSteps: number): void {
  const state = createRace(seed, runners);
  const history: StepHistory = {
    prevOffset: state.runners.map((r) => r.offset),
    prevDist: state.runners.map((r) => r.distance),
    prevSpeed: state.runners.map((r) => r.speed),
    prevLatDelta: state.runners.map(() => 0),
  };
  let prevSlow = slowMotion(state);
  let step = 0;
  let postSteps = 0;

  while (step < 6000) {
    stepRace(state, FIXED_DT);
    step += 1;
    summary.totalSteps += 1;
    const s = slowMotion(state);
    if (s < summary.slowMinSeen) summary.slowMinSeen = s;
    summary.maxSlowStepDelta = Math.max(summary.maxSlowStepDelta, Math.abs(s - prevSlow));
    prevSlow = s;
    if (!Number.isFinite(state.time) || !Number.isFinite(state.wait)) summary.nonFiniteCount += 1;
    inspectRunnerStep(summary, state, seed, step, history);
    inspectPairs(summary, state, seed, step);
    if (state.phase === 'finished') {
      postSteps += 1;
      if (postSteps >= postFinishSteps) break;
    }
  }

  if (state.phase !== 'finished') summary.unfinishedCount += 1;
  if (!isPermutation(state.order, runners)) summary.badOrderCount += 1;
  if (slowMotion(state) !== 1) summary.slowNotRestored += 1;
}

export function runKinematicsCheck(cfg: Config, seedAt: (k: number) => number, runners: number): string[] {
  const t0 = Date.now();
  const postFinishSteps = Math.round(5 / FIXED_DT);
  const summary = createSummary();
  for (let k = 0; k < cfg.kinematicsRaces; k += 1) {
    simulateRace(summary, seedAt(k), runners, postFinishSteps);
  }
  printKinematicsSummary(summary, cfg, runners, Date.now() - t0);
  return collectKinematicsFailures(summary);
}
