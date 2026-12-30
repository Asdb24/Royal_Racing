import { createHash, timingSafeEqual } from 'node:crypto';

function sha256Digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

export function bearerMatches(expected: string, headerValue: string | null): boolean {
  if (!expected || !headerValue) return false;
  const match = /^Bearer (\S+)$/.exec(headerValue);
  const provided = match?.[1];
  if (!provided) return false;
  return timingSafeEqual(sha256Digest(expected), sha256Digest(provided));
}
