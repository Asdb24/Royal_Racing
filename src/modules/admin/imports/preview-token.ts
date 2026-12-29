import crypto from 'node:crypto';

export function createPreviewToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

/** Keeps text that no token contains, such as a NUL character, away from the database. */
export function isPreviewToken(value: string): boolean {
  return /^[A-Za-z0-9_-]{32}$/.test(value);
}
