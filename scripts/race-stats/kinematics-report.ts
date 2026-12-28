import type { Config, Violation } from './stats';

export type KinematicsSummary = {
  totalSteps: number;
  totalPairs: number;
  totalLatTravel: number;
  nonFiniteCount: number;
  maxAbsOffset: number;
  maxLatDelta: number;
  maxLatDeltaInfo: string;
  latDeltaOver06: number;
  maxLatAccel: number;
  maxLatAccelInfo: string;
  latAccelOver008: number;
  jitterCount: number;
  maxSpeedDelta: number;
  speedDeltaOver15: number;
  backwardCount: number;
  overlapTotal: number;
  overlapPostFinish: number;
  minOverlapMetric: number;
  worstOverlapInfo: string;
  maxSlowStepDelta: number;
  slowMinSeen: number;
  slowNotRestored: number;
  badOrderCount: number;
  unfinishedCount: number;
  sampleViolations: Violation[];
};

export function createSummary(): KinematicsSummary {
  return {
    totalSteps: 0,
    totalPairs: 0,
    totalLatTravel: 0,
    nonFiniteCount: 0,
    maxAbsOffset: 0,
    maxLatDelta: 0,
    maxLatDeltaInfo: '',
    latDeltaOver06: 0,
    maxLatAccel: 0,
    maxLatAccelInfo: '',
    latAccelOver008: 0,
    jitterCount: 0,
    maxSpeedDelta: 0,
    speedDeltaOver15: 0,
    backwardCount: 0,
    overlapTotal: 0,
    overlapPostFinish: 0,
    minOverlapMetric: Infinity,
    worstOverlapInfo: '',
    maxSlowStepDelta: 0,
    slowMinSeen: 1,
    slowNotRestored: 0,
    badOrderCount: 0,
    unfinishedCount: 0,
    sampleViolations: [],
  };
}

export function recordViolation(summary: KinematicsSummary, v: Violation): void {
  if (summary.sampleViolations.length < 10) summary.sampleViolations.push(v);
}

export function printKinematicsSummary(
  summary: KinematicsSummary,
  cfg: Config,
  runners: number,
  elapsedMs: number,
): void {
  const avgLateralTravel = summary.totalLatTravel / (cfg.kinematicsRaces * runners);
  console.log(`--- 1. Kinematics & Overlap (${cfg.kinematicsRaces} races, ${summary.totalSteps} steps, ${summary.totalPairs} pairs, ${elapsedMs}ms) ---`);
  console.log(`unfinished:              ${summary.unfinishedCount}`);
  console.log(`bad order permutations:  ${summary.badOrderCount}`);
  console.log(`non-finite values:       ${summary.nonFiniteCount}`);
  console.log(`max |offset|:            ${summary.maxAbsOffset.toFixed(4)} (limit <= 34)`);
  console.log(`avg lateral travel/run:  ${avgLateralTravel.toFixed(2)} units (informational)`);
  console.log(`max |Δoffset|/step:      ${summary.maxLatDelta.toFixed(4)} (limit <= 0.6, count>0.6: ${summary.latDeltaOver06}) [${summary.maxLatDeltaInfo}]`);
  console.log(`max |Δ²offset|/step:     ${summary.maxLatAccel.toFixed(4)} (limit <= 0.08, count>0.08: ${summary.latAccelOver008}) [${summary.maxLatAccelInfo}]`);
  console.log(`jitter events:           ${summary.jitterCount} (limit == 0)`);
  console.log(`max |Δspeed|/step:       ${summary.maxSpeedDelta.toFixed(4)} (limit <= 1.5, count>1.5: ${summary.speedDeltaOver15})`);
  console.log(`backward events:         ${summary.backwardCount} (limit == 0)`);
  console.log(`overlap pairs total:     ${summary.overlapTotal} (post-finish: ${summary.overlapPostFinish}, limit == 0)`);
  console.log(`min max(ds/32, dl/8):    ${summary.minOverlapMetric.toFixed(4)} (must be >= 1.0) [${summary.worstOverlapInfo}]`);
  console.log(`slowMotion min:          ${summary.slowMinSeen.toFixed(4)} (target 0.35)`);
  console.log(`slowMotion max step Δ:   ${summary.maxSlowStepDelta.toFixed(5)} (limit < 0.05)`);
  console.log(`slowMotion != 1 at +5s:  ${summary.slowNotRestored} (limit == 0)`);
  if (summary.sampleViolations.length > 0) {
    console.log('sample violations:');
    for (const v of summary.sampleViolations) {
      console.log(`  [${v.kind}] seed=${v.seed} step=${v.step} t=${v.time.toFixed(2)} phase=${v.phase} ${v.detail}`);
    }
  }
  console.log('');
}

export function collectKinematicsFailures(summary: KinematicsSummary): string[] {
  const failures: string[] = [];
  if (summary.unfinishedCount > 0) failures.push(`unfinished=${summary.unfinishedCount}`);
  if (summary.badOrderCount > 0) failures.push(`badOrder=${summary.badOrderCount}`);
  if (summary.nonFiniteCount > 0) failures.push(`nonFinite=${summary.nonFiniteCount}`);
  if (summary.maxAbsOffset > 34) failures.push(`maxAbsOffset=${summary.maxAbsOffset.toFixed(4)} > 34`);
  if (summary.latDeltaOver06 > 0) failures.push(`latDeltaOver06=${summary.latDeltaOver06}`);
  if (summary.latAccelOver008 > 0) failures.push(`latAccelOver008=${summary.latAccelOver008}`);
  if (summary.jitterCount > 0) failures.push(`jitter=${summary.jitterCount}`);
  if (summary.speedDeltaOver15 > 0) failures.push(`speedDeltaOver15=${summary.speedDeltaOver15}`);
  if (summary.backwardCount > 0) failures.push(`backward=${summary.backwardCount}`);
  if (summary.overlapTotal > 0) failures.push(`overlap=${summary.overlapTotal} (postFinish=${summary.overlapPostFinish})`);
  if (Math.abs(summary.slowMinSeen - 0.35) > 1e-4) failures.push(`slowMin=${summary.slowMinSeen}`);
  if (summary.maxSlowStepDelta >= 0.05) failures.push(`maxSlowStepDelta=${summary.maxSlowStepDelta}`);
  if (summary.slowNotRestored > 0) failures.push(`slowNotRestored=${summary.slowNotRestored}`);
  return failures;
}
