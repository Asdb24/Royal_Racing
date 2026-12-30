import { sha256Hex } from './seed-crypto';
import type {
  BallotDrawEntryInput,
  BallotDrawEntryOutput,
  BallotDrawOutput,
  BallotProof,
  BallotProofVerification,
} from './types';

const HEX_64_RE = /^[a-f0-9]{64}$/;

export function computeEntriesDigest(entries: readonly BallotDrawEntryInput[]): string {
  const canonical = [...entries]
    .sort((a, b) => a.id - b.id)
    .map((e) => `${e.id}:${e.standId}:${e.quantity}:${e.createdAtMs}`)
    .join('\n');
  return sha256Hex(canonical);
}

export function computeBallotDraw(input: {
  lotteryId: number;
  seedSecret: string;
  entries: readonly BallotDrawEntryInput[];
  standCapacities: ReadonlyMap<number, number>;
}): BallotDrawOutput {
  const entriesDigest = computeEntriesDigest(input.entries);
  const finalSeed = sha256Hex(`${input.seedSecret}:${input.lotteryId}:${entriesDigest}`);
  const ranked = input.entries.map((entry) => ({
    ...entry,
    drawRank: sha256Hex(`${finalSeed}:${entry.id}`),
  }));

  const byStand = new Map<number, typeof ranked>();
  for (const row of ranked) {
    const bucket = byStand.get(row.standId) ?? [];
    bucket.push(row);
    byStand.set(row.standId, bucket);
  }

  const resultById = new Map<number, BallotDrawEntryOutput>();
  for (const [standId, bucket] of byStand.entries()) {
    bucket.sort((a, b) => (a.drawRank < b.drawRank ? -1 : a.drawRank > b.drawRank ? 1 : a.id - b.id));
    let remaining = input.standCapacities.get(standId) ?? 0;
    for (const entry of bucket) {
      const won = remaining >= entry.quantity;
      if (won) remaining -= entry.quantity;
      resultById.set(entry.id, {
        id: entry.id,
        standId: entry.standId,
        quantity: entry.quantity,
        drawRank: entry.drawRank,
        result: won ? 'won' : 'lost',
      });
    }
  }

  const results = [...input.entries]
    .sort((a, b) => a.id - b.id)
    .map((e) => resultById.get(e.id)!);

  return { entriesDigest, finalSeed, results };
}

function validateProofFormat(proof: BallotProof): boolean {
  if (!Number.isInteger(proof.lotteryId) || proof.lotteryId <= 0) return false;
  if (!HEX_64_RE.test(proof.seedCommitment)) return false;
  if (!HEX_64_RE.test(proof.seedRevealed)) return false;
  if (!HEX_64_RE.test(proof.entriesDigest)) return false;
  for (const s of proof.stands) {
    if (!Number.isInteger(s.standId) || s.standId <= 0) return false;
    if (!Number.isInteger(s.standCapacity) || s.standCapacity < 0) return false;
  }
  for (const e of proof.entries) {
    if (!Number.isInteger(e.entryId) || e.entryId <= 0) return false;
    if (!Number.isInteger(e.standId) || e.standId <= 0) return false;
    if (!Number.isInteger(e.quantity) || e.quantity <= 0) return false;
    if (!Number.isSafeInteger(e.createdAtMs) || e.createdAtMs < 0) return false;
    if (!HEX_64_RE.test(e.drawRank)) return false;
    if (e.result !== 'won' && e.result !== 'lost') return false;
  }
  return true;
}

export function verifyBallotProof(proof: BallotProof): BallotProofVerification {
  if (!validateProofFormat(proof)) {
    return { valid: false, reason: 'INVALID_FORMAT' };
  }
  if (sha256Hex(proof.seedRevealed) !== proof.seedCommitment) {
    return { valid: false, reason: 'COMMITMENT_MISMATCH' };
  }

  const standCapacities = new Map<number, number>();
  for (const s of proof.stands) {
    if (standCapacities.has(s.standId)) {
      return { valid: false, reason: 'INVALID_FORMAT' };
    }
    standCapacities.set(s.standId, s.standCapacity);
  }

  const seenIds = new Set<number>();
  for (const e of proof.entries) {
    if (seenIds.has(e.entryId)) return { valid: false, reason: 'DUPLICATE_ENTRY_ID' };
    seenIds.add(e.entryId);
    if (!standCapacities.has(e.standId)) return { valid: false, reason: 'UNKNOWN_STAND' };
  }

  const draw = computeBallotDraw({
    lotteryId: proof.lotteryId,
    seedSecret: proof.seedRevealed,
    entries: proof.entries.map((e) => ({
      id: e.entryId,
      standId: e.standId,
      quantity: e.quantity,
      createdAtMs: e.createdAtMs,
    })),
    standCapacities,
  });

  if (draw.entriesDigest !== proof.entriesDigest) {
    return { valid: false, reason: 'DIGEST_MISMATCH' };
  }

  const expectedById = new Map(draw.results.map((r) => [r.id, r]));
  for (const e of proof.entries) {
    const expected = expectedById.get(e.entryId)!;
    if (e.drawRank !== expected.drawRank) return { valid: false, reason: 'RANK_MISMATCH' };
    if (e.result !== expected.result) return { valid: false, reason: 'RESULT_MISMATCH' };
  }

  return { valid: true };
}
