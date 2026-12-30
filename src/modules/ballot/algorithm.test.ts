import { expect, it } from 'vitest';
import { computeBallotDraw, computeEntriesDigest, verifyBallotProof } from './algorithm';
import { sha256Hex } from './seed-crypto';
import type { BallotProof } from './types';

function makeProofFromDraw(input: {
  lotteryId: number; seedSecret: string;
  entries: Array<{ id: number; standId: number; quantity: number; createdAtMs: number }>;
  standCapacities: Map<number, number>;
}): BallotProof {
  const draw = computeBallotDraw(input);
  return {
    lotteryId: input.lotteryId, raceDayId: 1, raceDaySlug: 'tokyo-2027-05-30', status: 'completed',
    seedCommitment: sha256Hex(input.seedSecret), seedRevealed: input.seedSecret,
    entriesDigest: draw.entriesDigest, drawnAt: '2027-05-10T10:00:00.000Z', claimEndsAt: '2027-05-12T10:00:00.000Z',
    stands: [...input.standCapacities.entries()].map(([standId, standCapacity]) => ({ standId, standCode: 'finish' as const, standCapacity })),
    entries: draw.results.map((r) => ({
      entryId: r.id, standId: r.standId, standCode: 'finish' as const, quantity: r.quantity,
      createdAtMs: input.entries.find((e) => e.id === r.id)!.createdAtMs, drawRank: r.drawRank, result: r.result,
    })),
  };
}

it('applies skip-and-fill deterministically for stand capacity', () => {
  const seedSecret = 'f'.repeat(64);
  const entries = [
    { id: 1, standId: 10, quantity: 3, createdAtMs: 1000 },
    { id: 2, standId: 10, quantity: 4, createdAtMs: 2000 },
    { id: 3, standId: 10, quantity: 2, createdAtMs: 3000 },
    { id: 4, standId: 10, quantity: 1, createdAtMs: 4000 },
  ];
  const draw = computeBallotDraw({ lotteryId: 5, seedSecret, entries, standCapacities: new Map([[10, 5]]) });
  let rem = 5;
  for (const row of [...draw.results].sort((a, b) => (a.drawRank < b.drawRank ? -1 : 1))) {
    expect(row.result).toBe(rem >= row.quantity ? 'won' : 'lost');
    if (rem >= row.quantity) rem -= row.quantity;
  }
  expect(rem).toBeGreaterThanOrEqual(0);
  expect(verifyBallotProof(makeProofFromDraw({ lotteryId: 5, seedSecret, entries, standCapacities: new Map([[10, 5]]) }))).toEqual({ valid: true });
});

it('handles zero entries and zero capacity', () => {
  const seedSecret = '1'.repeat(64);
  const emptyDraw = computeBallotDraw({ lotteryId: 1, seedSecret, entries: [], standCapacities: new Map([[1, 10]]) });
  expect(emptyDraw.results).toEqual([]);
  expect(emptyDraw.entriesDigest).toBe(computeEntriesDigest([]));
  const zeroCap = computeBallotDraw({ lotteryId: 2, seedSecret, entries: [{ id: 1, standId: 1, quantity: 1, createdAtMs: 5000 }], standCapacities: new Map([[1, 0]]) });
  expect(zeroCap.results[0]?.result).toBe('lost');
});

it('detects every tamper class in verifyBallotProof', () => {
  const valid = makeProofFromDraw({
    lotteryId: 9, seedSecret: 'a'.repeat(64),
    entries: [{ id: 1, standId: 10, quantity: 2, createdAtMs: 1000 }, { id: 2, standId: 10, quantity: 2, createdAtMs: 2000 }],
    standCapacities: new Map([[10, 2]]),
  });
  expect(verifyBallotProof(valid)).toEqual({ valid: true });
  expect(verifyBallotProof({ ...valid, seedRevealed: 'bad' })).toEqual({ valid: false, reason: 'INVALID_FORMAT' });
  expect(verifyBallotProof({ ...valid, seedCommitment: 'b'.repeat(64) })).toEqual({ valid: false, reason: 'COMMITMENT_MISMATCH' });
  expect(verifyBallotProof({ ...valid, entriesDigest: 'c'.repeat(64) })).toEqual({ valid: false, reason: 'DIGEST_MISMATCH' });
  expect(verifyBallotProof({ ...valid, entries: valid.entries.map((e, i) => (i === 0 ? { ...e, drawRank: 'd'.repeat(64) } : e)) })).toEqual({ valid: false, reason: 'RANK_MISMATCH' });
  expect(verifyBallotProof({ ...valid, entries: valid.entries.map((e, i) => (i === 0 ? { ...e, result: e.result === 'won' ? 'lost' : 'won' } : e)) })).toEqual({ valid: false, reason: 'RESULT_MISMATCH' });
  expect(verifyBallotProof({ ...valid, entries: [valid.entries[0]!, valid.entries[0]!] })).toEqual({ valid: false, reason: 'DUPLICATE_ENTRY_ID' });
  expect(verifyBallotProof({ ...valid, stands: [] })).toEqual({ valid: false, reason: 'UNKNOWN_STAND' });
});
