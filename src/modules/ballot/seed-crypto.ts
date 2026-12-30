import crypto from 'node:crypto';

const CIPHER_PREFIX = 'v2';
const HKDF_SALT = Buffer.from('royal-racing:ballot-seed-salt:v1', 'utf8');
const HKDF_INFO = Buffer.from('royal-racing:ballot-seed:v1', 'utf8');
const HEX_64_RE = /^[a-f0-9]{64}$/;
const CIPHERTEXT_V2_RE = /^v2:([a-z0-9_-]{1,16}):([a-f0-9]{24}):([a-f0-9]{32}):([a-f0-9]{128})$/;
const CIPHERTEXT_V1_RE = /^v1:([a-f0-9]{24}):([a-f0-9]{32}):([a-f0-9]{128})$/;

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function deriveBallotSeedKey(masterSecret: string): Buffer {
  return Buffer.from(
    crypto.hkdfSync('sha256', Buffer.from(masterSecret, 'utf8'), HKDF_SALT, HKDF_INFO, 32),
  );
}

export function computeKeyId(masterSecret: string): string {
  return sha256Hex(`ballot-kid:${masterSecret}`).slice(0, 8);
}

export function buildSeedAad(raceDayId: number, seedCommitment: string): Buffer {
  return Buffer.from(`race_day:${raceDayId}:${seedCommitment}`, 'utf8');
}

export function generateSeedCommitment(
  masterSecret: string,
  raceDayId: number,
): { seedCommitment: string; seedSecretCiphertext: string } {
  if (!masterSecret) {
    throw new Error('No ballot seed secret configured');
  }
  const seedSecret = crypto.randomBytes(32).toString('hex');
  const seedCommitment = sha256Hex(seedSecret);
  const key = deriveBallotSeedKey(masterSecret);
  const kid = computeKeyId(masterSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(buildSeedAad(raceDayId, seedCommitment));
  const ct = Buffer.concat([cipher.update(seedSecret, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    seedCommitment,
    seedSecretCiphertext: `${CIPHER_PREFIX}:${kid}:${iv.toString('hex')}:${tag.toString('hex')}:${ct.toString('hex')}`,
  };
}

function decryptWithSingleSecret(
  masterSecret: string,
  raceDayId: number,
  seedCommitment: string,
  ivHex: string,
  tagHex: string,
  ctHex: string,
): string {
  const key = deriveBallotSeedKey(masterSecret);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAAD(buildSeedAad(raceDayId, seedCommitment));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(ctHex, 'hex')),
    decipher.final(),
  ]).toString('utf8');
  if (!HEX_64_RE.test(plain) || sha256Hex(plain) !== seedCommitment) {
    throw new Error('Decrypted ballot seed failed commitment check');
  }
  return plain;
}

export function decryptSeedSecret(
  candidateSecrets: string | readonly string[],
  raceDayId: number,
  seedCommitment: string,
  ciphertext: string,
): string {
  const secrets = (Array.isArray(candidateSecrets) ? candidateSecrets : [candidateSecrets]).filter(
    (s): s is string => typeof s === 'string' && s.length > 0,
  );
  if (secrets.length === 0) {
    throw new Error('No ballot seed secret configured');
  }
  if (!HEX_64_RE.test(seedCommitment)) {
    throw new Error('Invalid ballot seed commitment format');
  }
  const v2 = CIPHERTEXT_V2_RE.exec(ciphertext);
  const v1 = v2 ? null : CIPHERTEXT_V1_RE.exec(ciphertext);
  if (!v2 && !v1) {
    throw new Error('Invalid ballot seed ciphertext format');
  }

  const kid = v2 ? v2[1]! : null;
  const ivHex = v2 ? v2[2]! : v1![1]!;
  const tagHex = v2 ? v2[3]! : v1![2]!;
  const ctHex = v2 ? v2[4]! : v1![3]!;

  const ordered = kid
    ? [
        ...secrets.filter((s) => computeKeyId(s) === kid),
        ...secrets.filter((s) => computeKeyId(s) !== kid),
      ]
    : secrets;

  for (const secret of [...new Set(ordered)]) {
    try {
      return decryptWithSingleSecret(secret, raceDayId, seedCommitment, ivHex, tagHex, ctHex);
    } catch {
      // Try next candidate secret during key rotation without leaking crypto details.
    }
  }
  throw new Error('Failed to decrypt ballot seed secret');
}
