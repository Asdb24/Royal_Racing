// Independent ballot proof verifier (Node built-ins only).
// Usage: node scripts/verify-ballot.mjs <proof.json>
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const HEX_64_RE = /^[a-f0-9]{64}$/;

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function isPositiveInt(value) {
  return Number.isInteger(value) && value > 0;
}

function isNonNegativeInt(value) {
  return Number.isInteger(value) && value >= 0;
}

function validateProofShape(proof) {
  if (!proof || typeof proof !== 'object') return false;
  if (!isPositiveInt(proof.lotteryId)) return false;
  if (typeof proof.seedCommitment !== 'string' || !HEX_64_RE.test(proof.seedCommitment)) return false;
  if (typeof proof.seedRevealed !== 'string' || !HEX_64_RE.test(proof.seedRevealed)) return false;
  if (typeof proof.entriesDigest !== 'string' || !HEX_64_RE.test(proof.entriesDigest)) return false;
  if (!Array.isArray(proof.stands) || !Array.isArray(proof.entries)) return false;
  for (const stand of proof.stands) {
    if (!stand || !isPositiveInt(stand.standId) || !isNonNegativeInt(stand.standCapacity)) {
      return false;
    }
  }
  for (const entry of proof.entries) {
    if (
      !entry ||
      !isPositiveInt(entry.entryId) ||
      !isPositiveInt(entry.standId) ||
      !isPositiveInt(entry.quantity) ||
      !Number.isSafeInteger(entry.createdAtMs) ||
      entry.createdAtMs < 0 ||
      typeof entry.drawRank !== 'string' ||
      !HEX_64_RE.test(entry.drawRank) ||
      (entry.result !== 'won' && entry.result !== 'lost')
    ) {
      return false;
    }
  }
  return true;
}

function buildCapacities(stands) {
  const capacities = new Map();
  for (const stand of stands) {
    if (capacities.has(stand.standId)) return null;
    capacities.set(stand.standId, stand.standCapacity);
  }
  return capacities;
}

function computeWinners(entries, capacities, finalSeed) {
  const byStand = new Map();
  const rankById = new Map();
  for (const entry of entries) {
    const rank = sha256Hex(`${finalSeed}:${entry.entryId}`);
    rankById.set(entry.entryId, rank);
    const bucket = byStand.get(entry.standId) ?? [];
    bucket.push({ ...entry, computedRank: rank });
    byStand.set(entry.standId, bucket);
  }

  const resultById = new Map();
  for (const [standId, bucket] of byStand.entries()) {
    bucket.sort((a, b) =>
      a.computedRank < b.computedRank ? -1 : a.computedRank > b.computedRank ? 1 : a.entryId - b.entryId,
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

export function verifyBallotProofStandalone(proof) {
  if (!validateProofShape(proof)) {
    return { valid: false, reason: 'INVALID_FORMAT' };
  }
  if (sha256Hex(proof.seedRevealed) !== proof.seedCommitment) {
    return { valid: false, reason: 'COMMITMENT_MISMATCH' };
  }
  const capacities = buildCapacities(proof.stands);
  if (!capacities) {
    return { valid: false, reason: 'INVALID_FORMAT' };
  }

  const seenIds = new Set();
  for (const entry of proof.entries) {
    if (seenIds.has(entry.entryId)) return { valid: false, reason: 'DUPLICATE_ENTRY_ID' };
    seenIds.add(entry.entryId);
    if (!capacities.has(entry.standId)) return { valid: false, reason: 'UNKNOWN_STAND' };
  }

  const canonical = [...proof.entries]
    .sort((a, b) => a.entryId - b.entryId)
    .map((e) => `${e.entryId}:${e.standId}:${e.quantity}:${e.createdAtMs}`)
    .join('\n');
  const entriesDigest = sha256Hex(canonical);
  if (entriesDigest !== proof.entriesDigest) {
    return { valid: false, reason: 'DIGEST_MISMATCH' };
  }

  const finalSeed = sha256Hex(`${proof.seedRevealed}:${proof.lotteryId}:${entriesDigest}`);
  const { rankById, resultById } = computeWinners(proof.entries, capacities, finalSeed);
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

function runCli() {
  const filePath = process.argv[2];
  const raw = filePath
    ? fs.readFileSync(path.resolve(filePath), 'utf8')
    : fs.readFileSync(0, 'utf8');
  const proof = JSON.parse(raw);
  const verdict = verifyBallotProofStandalone(proof);
  console.log(JSON.stringify(verdict));
  process.exit(verdict.valid ? 0 : 1);
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  runCli();
}
