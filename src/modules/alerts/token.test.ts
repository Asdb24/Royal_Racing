import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  deriveAlertUnsubKey,
  signAlertUnsubToken,
  verifyAlertUnsubToken,
} from './token';

const AUTH_SECRET = 'a'.repeat(48);
const OTHER_SECRET = 'b'.repeat(48);

describe('race alert unsubscribe token (HKDF + HMAC-SHA256)', () => {
  it('derives a 32-byte key distinct from raw authSecret', () => {
    const key = deriveAlertUnsubKey(AUTH_SECRET);
    expect(key).toBeInstanceOf(Buffer);
    expect(key.length).toBe(32);
    expect(key.equals(crypto.createHash('sha256').update(AUTH_SECRET).digest())).toBe(false);
    expect(key.equals(Buffer.from(AUTH_SECRET, 'utf8').subarray(0, 32))).toBe(false);
  });

  it('signs and verifies tokens including userIds containing dots', () => {
    const token = signAlertUnsubToken({ alertId: 42, userId: 'user.with.dots+1' }, AUTH_SECRET);
    expect(token.startsWith('RRA1.42.')).toBe(true);
    expect(verifyAlertUnsubToken(token, AUTH_SECRET)).toEqual({
      alertId: 42,
      userId: 'user.with.dots+1',
    });
  });

  it('rejects tampered alertId, tampered userId, wrong secret, and foreign token prefixes', () => {
    const token = signAlertUnsubToken({ alertId: 10, userId: 'alice' }, AUTH_SECRET);
    const parts = token.split('.');
    expect(parts).toHaveLength(4);

    // Mutate alertId
    expect(verifyAlertUnsubToken(`RRA1.11.${parts[2]}.${parts[3]}`, AUTH_SECRET)).toBeNull();
    // Mutate userId
    const bob = Buffer.from('bob', 'utf8').toString('base64url');
    expect(verifyAlertUnsubToken(`RRA1.10.${bob}.${parts[3]}`, AUTH_SECRET)).toBeNull();
    // Wrong secret
    expect(verifyAlertUnsubToken(token, OTHER_SECRET)).toBeNull();
    // Mutate signature byte
    const badSig = parts[3]!.slice(0, -1) + (parts[3]!.endsWith('A') ? 'B' : 'A');
    expect(verifyAlertUnsubToken(`RRA1.10.${parts[2]}.${badSig}`, AUTH_SECRET)).toBeNull();
    // Wrong prefix (ticket QR / invoice verify)
    expect(verifyAlertUnsubToken(`RR1.10.${parts[2]}.${parts[3]}`, AUTH_SECRET)).toBeNull();
    expect(verifyAlertUnsubToken(`RRV1.10.${parts[2]}.${parts[3]}`, AUTH_SECRET)).toBeNull();
    // Invalid alertId
    expect(verifyAlertUnsubToken(`RRA1.0.${parts[2]}.${parts[3]}`, AUTH_SECRET)).toBeNull();
    expect(verifyAlertUnsubToken(`RRA1.-1.${parts[2]}.${parts[3]}`, AUTH_SECRET)).toBeNull();
    expect(verifyAlertUnsubToken(`RRA1.999999999999.${parts[2]}.${parts[3]}`, AUTH_SECRET)).toBeNull();
  });

  it('rejects non-canonical base64url trailing bits on the final signature character', () => {
    const token = signAlertUnsubToken({ alertId: 7, userId: 'alice' }, AUTH_SECRET);
    const parts = token.split('.');
    const sig = parts[3]!;
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const lastIdx = alphabet.indexOf(sig[sig.length - 1]!);
    const malleableChar = alphabet[lastIdx ^ 1]!;
    const malleable = `RRA1.7.${parts[2]}.${sig.slice(0, -1)}${malleableChar}`;
    expect(malleable).not.toBe(token);
    expect(verifyAlertUnsubToken(malleable, AUTH_SECRET)).toBeNull();
  });
});
