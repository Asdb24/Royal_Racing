import { expect, it } from 'vitest';
import {
  computeKeyId,
  decryptSeedSecret,
  generateSeedCommitment,
  sha256Hex,
} from './seed-crypto';

const KEY_A = 'ballot-master-secret-alpha-0123456789abcdef';
const KEY_B = 'ballot-master-secret-beta-9876543210fedcba';
const KEY_C = 'ballot-master-secret-gamma-qwertyuiopasdfgh';

it('generates v2 ciphertext matching SHA-256 commitment and supports rotation', () => {
  const gen = generateSeedCommitment(KEY_A, 42);
  expect(gen.seedCommitment).toMatch(/^[a-f0-9]{64}$/);
  expect(gen.seedSecretCiphertext).toMatch(
    new RegExp(`^v2:${computeKeyId(KEY_A)}:[a-f0-9]{24}:[a-f0-9]{32}:[a-f0-9]{128}$`),
  );
  const revealed = decryptSeedSecret(KEY_A, 42, gen.seedCommitment, gen.seedSecretCiphertext);
  expect(sha256Hex(revealed)).toBe(gen.seedCommitment);

  const newGen = generateSeedCommitment(KEY_B, 11);
  expect(sha256Hex(decryptSeedSecret([KEY_B, KEY_A], 42, gen.seedCommitment, gen.seedSecretCiphertext))).toBe(gen.seedCommitment);
  expect(sha256Hex(decryptSeedSecret([KEY_B, KEY_A], 11, newGen.seedCommitment, newGen.seedSecretCiphertext))).toBe(newGen.seedCommitment);
});

it('supports legacy v1 ciphertext decryption', async () => {
  const crypto = await import('node:crypto');
  const seedSecret = crypto.randomBytes(32).toString('hex');
  const commitment = sha256Hex(seedSecret);
  const key = Buffer.from(
    crypto.hkdfSync('sha256', Buffer.from(KEY_A, 'utf8'), Buffer.from('royal-racing:ballot-seed-salt:v1', 'utf8'), Buffer.from('royal-racing:ballot-seed:v1', 'utf8'), 32),
  );
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`race_day:7:${commitment}`, 'utf8'));
  const ct = Buffer.concat([cipher.update(seedSecret, 'utf8'), cipher.final()]);
  const v1 = `v1:${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${ct.toString('hex')}`;
  expect(decryptSeedSecret(KEY_A, 7, commitment, v1)).toBe(seedSecret);
});

it('rejects wrong AAD, commitment, key, and tampered ciphertext without leaking secrets', () => {
  const gen = generateSeedCommitment(KEY_A, 99);
  const revealed = decryptSeedSecret(KEY_A, 99, gen.seedCommitment, gen.seedSecretCiphertext);
  const checkNoLeak = (fn: () => unknown) => {
    let message = '';
    try { fn(); throw new Error('Expected failure'); } catch (err) { message = err instanceof Error ? err.message : String(err); }
    expect(message).not.toContain(revealed);
    expect(message).not.toContain(KEY_A);
    expect(message).not.toContain(KEY_C);
    expect(message).not.toContain(gen.seedSecretCiphertext);
  };
  checkNoLeak(() => decryptSeedSecret(KEY_A, 100, gen.seedCommitment, gen.seedSecretCiphertext));
  checkNoLeak(() => decryptSeedSecret(KEY_A, 99, '0'.repeat(64), gen.seedSecretCiphertext));
  checkNoLeak(() => decryptSeedSecret(KEY_C, 99, gen.seedCommitment, gen.seedSecretCiphertext));
  checkNoLeak(() => decryptSeedSecret(KEY_A, 99, gen.seedCommitment, 'invalid-format'));
  checkNoLeak(() => decryptSeedSecret([], 99, gen.seedCommitment, gen.seedSecretCiphertext));
  const parts = gen.seedSecretCiphertext.split(':');
  const flipped = parts[4]!.startsWith('0') ? `1${parts[4]!.slice(1)}` : `0${parts[4]!.slice(1)}`;
  checkNoLeak(() => decryptSeedSecret(KEY_A, 99, gen.seedCommitment, `${parts[0]}:${parts[1]}:${parts[2]}:${parts[3]}:${flipped}`));
});
