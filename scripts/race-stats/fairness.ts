import { Worker } from 'node:worker_threads';
import {
  runFairnessSlice,
  type FairnessAccum,
  type FairnessWorkerInput,
} from './fairness-worker';
import { mergeFairnessAccums, reportFairnessAccum } from './fairness-report';
import type { Config } from './stats';

function spawnWorker(input: FairnessWorkerInput): Promise<FairnessAccum> {
  const workerUrl = new URL('./fairness-worker.ts', import.meta.url);
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerUrl, {
      execArgv: ['--import', 'tsx'],
      workerData: input,
    });
    worker.once('message', (msg: FairnessAccum) => resolve(msg));
    worker.once('error', reject);
    worker.once('exit', (code) => {
      if (code !== 0) reject(new Error(`fairness-worker exited with code ${code}`));
    });
  });
}

export async function runFairnessCheck(
  cfg: Config,
  runners = cfg.runners,
  raceCount = cfg.fairnessRaces,
  seedBase = cfg.seedBase,
  seedStep = cfg.seedStep,
): Promise<string[]> {
  const t0 = Date.now();
  const workersUsed = raceCount < 200 ? 1 : Math.min(cfg.workers, Math.max(1, Math.floor(raceCount / 100)));

  let parts: FairnessAccum[];
  if (workersUsed <= 1) {
    parts = [runFairnessSlice({ seedBase, seedStep, startIndex: 0, count: raceCount, runners })];
  } else {
    const baseChunk = Math.floor(raceCount / workersUsed);
    const remainder = raceCount % workersUsed;
    const jobs: Promise<FairnessAccum>[] = [];
    let offset = 0;
    for (let w = 0; w < workersUsed; w += 1) {
      const count = baseChunk + (w < remainder ? 1 : 0);
      if (count <= 0) continue;
      jobs.push(spawnWorker({ seedBase, seedStep, startIndex: offset, count, runners }));
      offset += count;
    }
    parts = await Promise.all(jobs);
  }

  const merged = mergeFairnessAccums(parts, runners);
  return reportFairnessAccum(merged, Date.now() - t0, workersUsed);
}
