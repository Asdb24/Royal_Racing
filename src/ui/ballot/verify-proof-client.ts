import type { BallotProof, BallotProofVerification } from '@/modules/ballot';

const HEX_64_RE = /^[a-f0-9]{64}$/;
const TEXT_ENCODER = new TextEncoder();
const HASH_BATCH_SIZE = 64;

async function sha256HexBrowser(input: string): Promise<string> {
  const data = TEXT_ENCODER.encode(input);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let out = '';
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}

function isValidProofShape(proof: BallotProof): boolean {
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

function collectStandCapacities(proof: BallotProof): Map<number, number> | null {
  const capacities = new Map<number, number>();
  for (const s of proof.stands) {
    if (capacities.has(s.standId)) return null;
    capacities.set(s.standId, s.standCapacity);
  }
  return capacities;
}

async function computeRankAndResults(
  proof: BallotProof,
  finalSeed: string,
  capacities: ReadonlyMap<number, number>,
): Promise<{
  rankById: Map<number, string>;
  resultById: Map<number, 'won' | 'lost'>;
}> {
  const rankById = new Map<number, string>();
  const byStand = new Map<number, Array<{ entryId: number; quantity: number; drawRank: string }>>();

  for (let i = 0; i < proof.entries.length; i += HASH_BATCH_SIZE) {
    const batch = proof.entries.slice(i, i + HASH_BATCH_SIZE);
    const ranks = await Promise.all(
      batch.map((entry) => sha256HexBrowser(`${finalSeed}:${entry.entryId}`)),
    );
    for (let j = 0; j < batch.length; j++) {
      const entry = batch[j]!;
      const computedRank = ranks[j]!;
      rankById.set(entry.entryId, computedRank);
      const bucket = byStand.get(entry.standId) ?? [];
      bucket.push({ entryId: entry.entryId, quantity: entry.quantity, drawRank: computedRank });
      byStand.set(entry.standId, bucket);
    }
  }

  const resultById = new Map<number, 'won' | 'lost'>();
  for (const [standId, bucket] of byStand.entries()) {
    bucket.sort((a, b) =>
      a.drawRank < b.drawRank ? -1 : a.drawRank > b.drawRank ? 1 : a.entryId - b.entryId,
    );
    let remaining = capacities.get(standId) ?? 0;
    for (const item of bucket) {
      const won = remaining >= item.quantity;
      if (won) remaining -= item.quantity;
      resultById.set(item.entryId, won ? 'won' : 'lost');
    }
  }
  return { rankById, resultById };
}

export async function verifyBallotProofInBrowser(
  proof: BallotProof,
): Promise<BallotProofVerification> {
  if (!isValidProofShape(proof)) {
    return { valid: false, reason: 'INVALID_FORMAT' };
  }
  if ((await sha256HexBrowser(proof.seedRevealed)) !== proof.seedCommitment) {
    return { valid: false, reason: 'COMMITMENT_MISMATCH' };
  }
  const capacities = collectStandCapacities(proof);
  if (!capacities) return { valid: false, reason: 'INVALID_FORMAT' };

  const seenIds = new Set<number>();
  for (const entry of proof.entries) {
    if (seenIds.has(entry.entryId)) return { valid: false, reason: 'DUPLICATE_ENTRY_ID' };
    seenIds.add(entry.entryId);
    if (!capacities.has(entry.standId)) return { valid: false, reason: 'UNKNOWN_STAND' };
  }

  const canonical = [...proof.entries]
    .sort((a, b) => a.entryId - b.entryId)
    .map((e) => `${e.entryId}:${e.standId}:${e.quantity}:${e.createdAtMs}`)
    .join('\n');
  const computedDigest = await sha256HexBrowser(canonical);
  if (computedDigest !== proof.entriesDigest) {
    return { valid: false, reason: 'DIGEST_MISMATCH' };
  }

  const finalSeed = await sha256HexBrowser(
    `${proof.seedRevealed}:${proof.lotteryId}:${computedDigest}`,
  );
  const { rankById, resultById } = await computeRankAndResults(proof, finalSeed, capacities);

  for (const entry of proof.entries) {
    if (entry.drawRank !== rankById.get(entry.entryId)) {
      return { valid: false, reason: 'RANK_MISMATCH' };
    }
    if (entry.result !== resultById.get(entry.entryId)) {
      return { valid: false, reason: 'RESULT_MISMATCH' };
    }
  }
  return { valid: true };
}
