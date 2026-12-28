import { FINISH, START } from './track';
import { MAX_OFFSET, MIN_OFFSET } from './kinematics';
import { resolveLateralStep } from './lateral-safety';
import { resolveLongitudinalStep } from './longitudinal-safety';
import { initialMidTarget, naturalPace, shuffleStyles } from './pace';
import { chooseDesiredLatVel } from './lane-selection';
import { FIXED_DT, type RaceState, type Runner } from './race-state';

const MAX_ACCUM_DT = 0.25;
const LANE_INIT_SPACING = 8.9;
const GATE_WAIT = 1.6;
const MAX_DT = 0.05;
const EPS = 1e-9;

// Earliest distance and random span where individual runners begin fanning out.
const FAN_START_MIN = 1850;
const FAN_START_SPAN = 160;

const POST_FINISH_COAST = 95;
const POST_FINISH_DECEL = 10;
const MIN_COAST_SPEED = 48;

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffledGates(count: number, rng: () => number): number[] {
  const gates = Array.from({ length: count }, (_, i) => i);
  for (let i = gates.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const current = gates[i];
    const swap = gates[j];
    if (current !== undefined && swap !== undefined) {
      gates[i] = swap;
      gates[j] = current;
    }
  }
  return gates;
}

export function createRace(seed: number, runners: number): RaceState {
  if (!Number.isInteger(runners) || runners < 2 || runners > 8) {
    throw new RangeError(`runners must be an integer between 2 and 8, got ${runners}`);
  }

  const rng = mulberry32(seed);
  const rand = (min: number, max: number) => min + rng() * (max - min);
  const gates = shuffledGates(runners, rng);
  const styles = shuffleStyles(runners, rng);
  const laneSpacing = Math.min(LANE_INIT_SPACING, (MAX_OFFSET - MIN_OFFSET - 1.5) / (runners - 1));

  const list: Runner[] = Array.from({ length: runners }, (_, index) => {
    const gate = gates[index] ?? index;
    const style = styles[index] ?? 'stalker';
    const offset = -((runners - 1) * laneSpacing) / 2 + gate * laneSpacing;
    return {
      index,
      gate,
      distance: START,
      offset,
      speed: 0,
      latVel: 0,
      prevDistance: START,
      prevOffset: offset,
      prevSpeed: 0,
      prevLatVel: 0,
      passDir: 0,
      style,
      midTarget: initialMidTarget(style, rng),
      aimOffset: offset,
      fanStart: FAN_START_MIN + Math.floor(rng() * FAN_START_SPAN),
      stretchBias: rand(-1, 1),
      stretchLane: null,
      gait: rand(0, 6.3),
      finished: false,
      base: rand(91.8, 93.8),
      early: rand(-2.4, 2.4),
      kick: rand(0.5, 9.5),
      amp: rand(4.5, 8.2),
      freq: rand(0.32, 0.64),
      phase: rand(0, 6.3),
    };
  });

  return { phase: 'gate', time: 0, wait: GATE_WAIT, accumulator: 0, runners: list, order: [] };
}

function snapshotRunners(runners: readonly Runner[]): void {
  for (const r of runners) {
    r.prevDistance = r.distance;
    r.prevOffset = r.offset;
    r.prevSpeed = r.speed;
    r.prevLatVel = r.latVel;
  }
}

function computePaceTarget(
  runner: Runner,
  time: number,
  mean: number,
  leadDist: number,
  meanOffset: number,
  packLatStd: number,
  isFinishedPhase: boolean,
  stepDt: number,
): number {
  if (isFinishedPhase) return Math.max(MIN_COAST_SPEED, runner.prevSpeed - stepDt * POST_FINISH_DECEL);
  if (runner.finished) {
    return runner.prevDistance > FINISH + POST_FINISH_COAST
      ? Math.max(MIN_COAST_SPEED, runner.prevSpeed - stepDt * POST_FINISH_DECEL)
      : runner.prevSpeed;
  }
  return naturalPace(runner, time, mean, leadDist, meanOffset, packLatStd);
}

export function stepRace(state: RaceState, dt: number): void {
  if (!Number.isFinite(dt) || dt <= 0) return;
  const stepDt = Math.min(dt, MAX_DT);
  const runners = state.runners;
  snapshotRunners(runners);

  if (state.phase === 'gate') {
    state.time += stepDt;
    state.wait -= stepDt;
    if (state.wait <= EPS) {
      state.phase = 'run';
      state.time = 0;
      state.wait = 0;
    }
    return;
  }

  const isFinishedPhase = state.phase === 'finished';
  if (!isFinishedPhase) state.time += stepDt;

  let distSum = 0;
  let offsetSum = 0;
  let leadDist = -Infinity;
  for (const r of runners) {
    distSum += r.prevDistance;
    offsetSum += r.prevOffset;
    if (r.prevDistance > leadDist) leadDist = r.prevDistance;
  }
  const mean = distSum / runners.length;
  const meanOffset = offsetSum / runners.length;
  let varOff = 0;
  for (const r of runners) {
    const d = r.prevOffset - meanOffset;
    varOff += d * d;
  }
  const packLatStd = Math.max(4, Math.sqrt(varOff / runners.length));

  const paceTargets = runners.map((r) =>
    computePaceTarget(r, state.time, mean, leadDist, meanOffset, packLatStd, isFinishedPhase, stepDt),
  );
  const desiredLatVels = runners.map((r, i) =>
    chooseDesiredLatVel(runners, r, paceTargets[i] ?? r.prevSpeed, state.time, isFinishedPhase, stepDt),
  );

  resolveLateralStep(runners, desiredLatVels, stepDt);
  const newlyFinished = resolveLongitudinalStep(runners, paceTargets, stepDt, isFinishedPhase, FINISH);

  if (newlyFinished.length > 0) {
    for (const item of newlyFinished) state.order.push(item.index);
    if (state.order.length === runners.length) state.phase = 'finished';
  }
}

export function advanceRace(state: RaceState, elapsedSeconds: number): void {
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0) return;
  state.accumulator += Math.min(elapsedSeconds, MAX_ACCUM_DT);
  while (state.accumulator + EPS >= FIXED_DT) {
    stepRace(state, FIXED_DT);
    state.accumulator = Math.max(0, state.accumulator - FIXED_DT);
  }
}
