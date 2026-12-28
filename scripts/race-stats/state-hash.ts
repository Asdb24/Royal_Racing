import { createHash } from 'node:crypto';
import {
  FIXED_DT,
  createRace,
  slowMotion,
  standings,
  stepRace,
  type RaceState,
} from '../../src/race-sim';

const numBuf = new ArrayBuffer(8);
const numView = new DataView(numBuf);
const numBytes = new Uint8Array(numBuf);

function feedByte(hash: ReturnType<typeof createHash>, b: number): void {
  hash.update(Uint8Array.of(b & 0xff));
}

function feedNumber(hash: ReturnType<typeof createHash>, n: number): void {
  numView.setFloat64(0, n, true);
  hash.update(numBytes);
}

function feedString(hash: ReturnType<typeof createHash>, s: string): void {
  const encoded = Buffer.from(s, 'utf8');
  feedNumber(hash, encoded.length);
  hash.update(encoded);
}

function feedState(hash: ReturnType<typeof createHash>, state: RaceState): void {
  feedString(hash, state.phase);
  feedNumber(hash, state.time);
  feedNumber(hash, state.wait);
  feedNumber(hash, state.accumulator);
  feedNumber(hash, state.order.length);
  for (const idx of state.order) feedNumber(hash, idx);
  const liveStandings = standings(state);
  feedNumber(hash, liveStandings.length);
  for (const idx of liveStandings) feedNumber(hash, idx);
  feedNumber(hash, slowMotion(state));
  feedNumber(hash, state.runners.length);
  for (const r of state.runners) {
    feedNumber(hash, r.index);
    feedNumber(hash, r.gate);
    feedNumber(hash, r.distance);
    feedNumber(hash, r.offset);
    feedNumber(hash, r.speed);
    feedNumber(hash, r.latVel);
    feedNumber(hash, r.prevDistance);
    feedNumber(hash, r.prevOffset);
    feedNumber(hash, r.prevSpeed);
    feedNumber(hash, r.prevLatVel);
    feedNumber(hash, r.passDir);
    feedString(hash, r.style);
    feedNumber(hash, r.midTarget);
    feedNumber(hash, r.aimOffset);
    feedNumber(hash, r.fanStart);
    feedNumber(hash, r.stretchBias);
    if (r.stretchLane === null) {
      feedByte(hash, 0);
      feedNumber(hash, Number.NaN);
    } else {
      feedByte(hash, 1);
      feedNumber(hash, r.stretchLane);
    }
    feedNumber(hash, r.gait);
    feedByte(hash, r.finished ? 1 : 0);
    feedNumber(hash, r.base);
    feedNumber(hash, r.early);
    feedNumber(hash, r.kick);
    feedNumber(hash, r.amp);
    feedNumber(hash, r.freq);
    feedNumber(hash, r.phase);
  }
}

export function computeStateHash(raceCount: number): string {
  const hash = createHash('sha256');
  for (let k = 0; k < raceCount; k += 1) {
    const runners = 2 + (k % 7);
    const seed = 1 + k * 997;
    const state = createRace(seed, runners);
    feedNumber(hash, seed);
    feedNumber(hash, runners);
    feedNumber(hash, 0);
    feedState(hash, state);

    let postSteps = 0;
    for (let step = 1; step <= 6000; step += 1) {
      stepRace(state, FIXED_DT);
      if (step % 20 === 0) {
        feedNumber(hash, step);
        feedState(hash, state);
      }
      if (state.phase === 'finished') {
        postSteps += 1;
        if (postSteps >= 60) {
          feedNumber(hash, step);
          feedState(hash, state);
          break;
        }
      }
    }
  }
  return hash.digest('hex');
}

function readRaceCount(): number {
  const raw = process.argv.slice(2).find((arg) => arg.startsWith('--races='));
  if (!raw) return 300;
  const parsed = Number.parseInt(raw.slice('--races='.length), 10);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`Invalid integer for --races: ${raw}`);
  }
  return parsed;
}

const raceCount = readRaceCount();
console.log(`HASH_${raceCount}=${computeStateHash(raceCount)}`);
