import { runFairnessCheck } from './fairness';
import { runInvarianceCheck } from './invariance';
import { runKinematicsCheck } from './kinematics';
import { runRealismCheck } from './realism';
import { readConfig } from './stats';

async function main(): Promise<void> {
  const cfg = readConfig();
  const seedAt = (k: number) => cfg.seedBase + k * cfg.seedStep;

  console.log('=== Race Engine Verification ===');
  console.log(
    `seed formula: ${cfg.seedBase} + k * ${cfg.seedStep} | runners=${cfg.runners} | workers=${cfg.workers} | kinematics=${cfg.kinematicsRaces} | fairness=${cfg.fairnessRaces} | realism=${cfg.realismRaces} | hz=${cfg.hzRaces}`,
  );
  console.log('');

  const failures: string[] = [];
  if (cfg.multiCounts) {
    const counts = [
      { runners: 5, races: 20000, base: cfg.seedBase + 1000000 },
      { runners: 6, races: 20000, base: cfg.seedBase + 2000000 },
      { runners: 7, races: 20000, base: cfg.seedBase + 3000000 },
      { runners: 8, races: cfg.fairnessRaces, base: cfg.seedBase },
    ];
    for (const c of counts) {
      failures.push(...(await runFairnessCheck(cfg, c.runners, c.races, c.base, cfg.seedStep)));
    }
  } else if (cfg.fairnessOnly) {
    failures.push(...(await runFairnessCheck(cfg, cfg.runners, cfg.fairnessRaces, cfg.seedBase, cfg.seedStep)));
  } else {
    failures.push(
      ...runKinematicsCheck(cfg, seedAt, cfg.runners),
      ...(await runFairnessCheck(cfg, cfg.runners, cfg.fairnessRaces, cfg.seedBase, cfg.seedStep)),
      ...runInvarianceCheck(cfg, seedAt, cfg.runners),
      ...runRealismCheck(cfg, seedAt, cfg.runners),
    );
  }

  console.log('');
  if (failures.length > 0) {
    console.error(`FAILED (${failures.length}): ${failures.join(', ')}`);
    process.exit(1);
  }
  console.log('ALL CHECKS PASSED');
}

void main();
