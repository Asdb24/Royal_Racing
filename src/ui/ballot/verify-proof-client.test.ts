import { describe, expect, it, vi } from 'vitest';
import { computeBallotDraw, sha256Hex, type BallotProof } from '@/modules/ballot';
import { verifyBallotProofInBrowser } from './verify-proof-client';

function buildValidProof(entries: Array<{ id: number; standId: number; quantity: number; createdAtMs: number }>): BallotProof {
  const seedRevealed = 'a'.repeat(64);
  const seedCommitment = sha256Hex(seedRevealed);
  const standCapacities = new Map<number, number>([
    [1, 3],
    [2, 5],
  ]);
  const draw = computeBallotDraw({
    lotteryId: 42,
    seedSecret: seedRevealed,
    entries,
    standCapacities,
  });

  return {
    lotteryId: 42,
    raceDayId: 7,
    raceDaySlug: 'tokyo-2027-05-30',
    status: 'claim_window',
    seedCommitment,
    seedRevealed,
    entriesDigest: draw.entriesDigest,
    drawnAt: '2027-05-20T10:00:00.000Z',
    claimEndsAt: '2027-05-22T10:00:00.000Z',
    stands: [
      { standId: 1, standCode: 'main', standCapacity: 3 },
      { standId: 2, standCode: 'finish', standCapacity: 5 },
    ],
    entries: draw.results.map((r) => {
      const src = entries.find((e) => e.id === r.id)!;
      return {
        entryId: r.id,
        standId: r.standId,
        standCode: r.standId === 1 ? 'main' : 'finish',
        quantity: r.quantity,
        createdAtMs: src.createdAtMs,
        drawRank: r.drawRank,
        result: r.result,
      };
    }),
  };
}

describe('verifyBallotProofInBrowser', () => {
  const sampleEntries = [
    { id: 101, standId: 1, quantity: 2, createdAtMs: 1_800_000_000_000 },
    { id: 102, standId: 1, quantity: 2, createdAtMs: 1_800_000_010_000 },
    { id: 103, standId: 1, quantity: 1, createdAtMs: 1_800_000_020_000 },
    { id: 104, standId: 2, quantity: 4, createdAtMs: 1_800_000_030_000 },
  ];

  it('verifies a valid proof with skip-and-fill results', async () => {
    const proof = buildValidProof(sampleEntries);
    await expect(verifyBallotProofInBrowser(proof)).resolves.toEqual({ valid: true });
  });

  it('verifies a zero-entry proof', async () => {
    const proof = buildValidProof([]);
    await expect(verifyBallotProofInBrowser(proof)).resolves.toEqual({ valid: true });
  });

  it('detects commitment, digest, rank, result, duplicate ID, unknown stand, and format tampering', async () => {
    const base = buildValidProof(sampleEntries);

    await expect(
      verifyBallotProofInBrowser({ ...base, seedCommitment: 'b'.repeat(64) }),
    ).resolves.toEqual({ valid: false, reason: 'COMMITMENT_MISMATCH' });

    await expect(
      verifyBallotProofInBrowser({ ...base, entriesDigest: 'c'.repeat(64) }),
    ).resolves.toEqual({ valid: false, reason: 'DIGEST_MISMATCH' });

    await expect(
      verifyBallotProofInBrowser({
        ...base,
        entries: base.entries.map((e, i) => (i === 0 ? { ...e, drawRank: 'd'.repeat(64) } : e)),
      }),
    ).resolves.toEqual({ valid: false, reason: 'RANK_MISMATCH' });

    await expect(
      verifyBallotProofInBrowser({
        ...base,
        entries: base.entries.map((e, i) =>
          i === 0 ? { ...e, result: e.result === 'won' ? 'lost' : 'won' } : e,
        ),
      }),
    ).resolves.toEqual({ valid: false, reason: 'RESULT_MISMATCH' });

    await expect(
      verifyBallotProofInBrowser({
        ...base,
        entries: [base.entries[0]!, { ...base.entries[0]! }],
      }),
    ).resolves.toEqual({ valid: false, reason: 'DUPLICATE_ENTRY_ID' });

    await expect(
      verifyBallotProofInBrowser({
        ...base,
        entries: base.entries.map((e, i) => (i === 0 ? { ...e, standId: 999 } : e)),
      }),
    ).resolves.toEqual({ valid: false, reason: 'UNKNOWN_STAND' });

    await expect(
      verifyBallotProofInBrowser({ ...base, lotteryId: 0 }),
    ).resolves.toEqual({ valid: false, reason: 'INVALID_FORMAT' });
  });
});

describe('verifyBallotProofInBrowser edge cases', () => {
  const sampleEntries = [
    { id: 101, standId: 1, quantity: 2, createdAtMs: 1_800_000_000_000 },
    { id: 102, standId: 1, quantity: 2, createdAtMs: 1_800_000_010_000 },
    { id: 103, standId: 1, quantity: 1, createdAtMs: 1_800_000_020_000 },
    { id: 104, standId: 2, quantity: 4, createdAtMs: 1_800_000_030_000 },
  ];

  it('rejects duplicate standId, negative standCapacity, and non-positive quantity', async () => {
    const base = buildValidProof(sampleEntries);

    await expect(
      verifyBallotProofInBrowser({
        ...base,
        stands: [base.stands[0]!, { ...base.stands[0]! }],
      }),
    ).resolves.toEqual({ valid: false, reason: 'INVALID_FORMAT' });

    await expect(
      verifyBallotProofInBrowser({
        ...base,
        stands: base.stands.map((s, i) => (i === 0 ? { ...s, standCapacity: -1 } : s)),
      }),
    ).resolves.toEqual({ valid: false, reason: 'INVALID_FORMAT' });

    await expect(
      verifyBallotProofInBrowser({
        ...base,
        entries: base.entries.map((e, i) => (i === 0 ? { ...e, quantity: 0 } : e)),
      }),
    ).resolves.toEqual({ valid: false, reason: 'INVALID_FORMAT' });
  });
});

describe('verifyBallotProofInBrowser tie-breaker', () => {
  it('breaks identical drawRank ties by ascending entryId', async () => {
    const tiedRankHex = '01'.repeat(32);
    const tiedRankBytes = new Uint8Array(32).fill(1);
    const originalDigest = globalThis.crypto.subtle.digest.bind(globalThis.crypto.subtle);
    const decoder = new TextDecoder();
    const spy = vi.spyOn(globalThis.crypto.subtle, 'digest').mockImplementation(async (alg, data) => {
      const text = decoder.decode(data instanceof ArrayBuffer ? new Uint8Array(data) : (data as ArrayBufferView));
      if (text.endsWith(':10') || text.endsWith(':20')) {
        return tiedRankBytes.buffer.slice(0);
      }
      return originalDigest(alg, data);
    });
    try {
      const seedRevealed = 'a'.repeat(64);
      const seedCommitment = sha256Hex(seedRevealed);
      const canonical = [
        '10:1:1:1800000000000',
        '20:1:1:1800000000000',
      ].join('\n');
      const entriesDigest = sha256Hex(canonical);
      const proof: BallotProof = {
        lotteryId: 99,
        raceDayId: 7,
        raceDaySlug: 'tokyo-2027-05-30',
        status: 'completed',
        seedCommitment,
        seedRevealed,
        entriesDigest,
        drawnAt: '2027-05-20T10:00:00.000Z',
        claimEndsAt: '2027-05-22T10:00:00.000Z',
        stands: [{ standId: 1, standCode: 'main', standCapacity: 1 }],
        entries: [
          { entryId: 20, standId: 1, standCode: 'main', quantity: 1, createdAtMs: 1_800_000_000_000, drawRank: tiedRankHex, result: 'lost' },
          { entryId: 10, standId: 1, standCode: 'main', quantity: 1, createdAtMs: 1_800_000_000_000, drawRank: tiedRankHex, result: 'won' },
        ],
      };
      await expect(verifyBallotProofInBrowser(proof)).resolves.toEqual({ valid: true });
      await expect(
        verifyBallotProofInBrowser({
          ...proof,
          entries: [
            { ...proof.entries[0]!, result: 'won' },
            { ...proof.entries[1]!, result: 'lost' },
          ],
        }),
      ).resolves.toEqual({ valid: false, reason: 'RESULT_MISMATCH' });
    } finally {
      spy.mockRestore();
    }
  });
});
