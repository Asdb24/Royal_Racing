import crypto from 'node:crypto';
import { isPgId } from '@/db/int4';

const TOKEN_PREFIX = 'RRA1';
const HKDF_SALT = 'royal-racing-alert-unsub-salt-v1';
const HKDF_INFO = 'royal-racing:race-alert-unsub:v1';
const TOKEN_RE = /^RRA1\.([1-9]\d{0,9})\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/;

export function deriveAlertUnsubKey(authSecret: string): Buffer {
  if (!authSecret || authSecret.length < 16) {
    throw new Error('authSecret must be at least 16 characters');
  }
  const derived = crypto.hkdfSync('sha256', authSecret, HKDF_SALT, HKDF_INFO, 32);
  return Buffer.from(derived);
}

export function signAlertUnsubToken(
  input: { alertId: number; userId: string },
  authSecret: string,
): string {
  if (!isPgId(input.alertId)) {
    throw new Error(`Invalid alertId for unsubscribe token: ${input.alertId}`);
  }
  if (!input.userId) {
    throw new Error('userId is required for unsubscribe token');
  }
  const userB64 = Buffer.from(input.userId, 'utf8').toString('base64url');
  const payload = `${TOKEN_PREFIX}.${input.alertId}.${userB64}`;
  const sig = crypto
    .createHmac('sha256', deriveAlertUnsubKey(authSecret))
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyAlertUnsubToken(
  token: string,
  authSecret: string,
): { alertId: number; userId: string } | null {
  if (typeof token !== 'string') return null;
  const match = TOKEN_RE.exec(token.trim());
  if (!match) return null;
  const alertId = Number(match[1]);
  const userB64 = match[2]!;
  const sigB64 = match[3]!;
  if (!isPgId(alertId)) return null;

  const payload = `${TOKEN_PREFIX}.${alertId}.${userB64}`;
  const expectedSig = crypto
    .createHmac('sha256', deriveAlertUnsubKey(authSecret))
    .update(payload)
    .digest();
  const actualSig = Buffer.from(sigB64, 'base64url');
  if (actualSig.length !== expectedSig.length) return null;
  if (actualSig.toString('base64url') !== sigB64) return null;
  if (!crypto.timingSafeEqual(actualSig, expectedSig)) return null;

  const userId = Buffer.from(userB64, 'base64url').toString('utf8');
  if (!userId) return null;
  return { alertId, userId };
}
