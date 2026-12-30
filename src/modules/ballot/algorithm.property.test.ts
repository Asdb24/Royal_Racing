import { expect, it } from 'vitest';
import { verifyBallotProofStandalone } from '../../../scripts/verify-ballot.mjs';
import { computeBallotDraw, verifyBallotProof } from './algorithm';
import { sha256Hex } from './seed-crypto';
import type { BallotProof } from './types';

function makePrng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function randomHex64(rand: () => number): string {
  let out = '';
  for (let i = 0; i < 64; i++) out += Math.floor(rand() * 16).toString(16);
  return out;
}

function runTrial(rand: () => number, trial: number) {
  const standCodes = ['bend', 'main', 'finish', 'standing'] as const;
  const stands = Array.from({ length: 1 + Math.floor(rand() * 4) }, (_, idx) => ({
    standId: 100 + idx, standCode: standCodes[idx]!, standCapacity: Math.floor(rand() * 31),
  }));
  const caps = new Map(stands.map((s) => [s.standId, s.standCapacity]));
  const entries = Array.from({ length: Math.floor(rand() * 81) }, (_, idx) => {
    const stand = stands[Math.floor(rand() * stands.length)]!;
    return { id: idx + 1, standId: stand.standId, standCode: stand.standCode, quantity: 1 + Math.floor(rand() * 6), createdAtMs: 1_800_000_000_000 + Math.floor(rand() * 100_000_000) };
  });
  const seedSecret = randomHex64(rand);
  const lotteryId = 1 + trial;
  const draw1 = computeBallotDraw({ lotteryId, seedSecret, entries, standCapacities: caps });
  const draw2 = computeBallotDraw({ lotteryId, seedSecret, entries: [...entries].sort(() => rand() - 0.5), standCapacities: caps });
  expect(draw2).toEqual(draw1);

  const wonByStand = new Map<number, number>();
  const entryById = new Map(entries.map((e) => [e.id, e]));
  for (const r of draw1.results) {
    expect(r.quantity).toBe(entryById.get(r.id)!.quantity);
    if (r.result === 'won') wonByStand.set(r.standId, (wonByStand.get(r.standId) ?? 0) + r.quantity);
  }
  for (const s of stands) expect(wonByStand.get(s.standId) ?? 0).toBeLessThanOrEqual(s.standCapacity);

  const proof: BallotProof = {
    lotteryId, raceDayId: 1, raceDaySlug: 'tokyo-prop', status: 'completed',
    seedCommitment: sha256Hex(seedSecret), seedRevealed: seedSecret, entriesDigest: draw1.entriesDigest,
    drawnAt: '2027-05-10T10:00:00.000Z', claimEndsAt: '2027-05-12T10:00:00.000Z', stands,
    entries: draw1.results.map((r) => ({ entryId: r.id, standId: r.standId, standCode: entryById.get(r.id)!.standCode, quantity: r.quantity, createdAtMs: entryById.get(r.id)!.createdAtMs, drawRank: r.drawRank, result: r.result })),
  };
  expect(verifyBallotProof(proof)).toEqual({ valid: true });
  expect(verifyBallotProofStandalone(proof)).toEqual({ valid: true });
  if (proof.entries.length > 0) {
    const flipped = { ...proof, entries: proof.entries.map((e, i) => (i === 0 ? { ...e, result: e.result === 'won' ? 'lost' as const : 'won' as const } : e)) };
    expect(verifyBallotProofStandalone(flipped).valid).toBe(false);
  }
}

it('enforces capacity, requested quantities, determinism, and standalone proof parity across 200 trials', () => {
  const rand = makePrng(0x20270530);
  for (let trial = 0; trial < 200; trial++) runTrial(rand, trial);
});
