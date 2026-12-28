const MAX_ERROR_LENGTH = 500;

const SECRET_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:sk|rk)_(?:test|live)_[A-Za-z0-9_]+/g,
  /\bwhsec_[A-Za-z0-9_]+/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /\bv1=[A-Fa-f0-9]+/g,
  /\bstripe-signature\s*[:=]\s*[^\s,;]+/gi,
  /\bx-simulator-signature\s*[:=]\s*[^\s,;]+/gi,
  /\b([a-z][a-z0-9+.-]*:\/\/)[^:@/\s]+:[^@/\s]+@/gi,
];

export function sanitizeErrorMessage(
  err: unknown,
  extraSecrets: readonly string[] = [],
): string {
  const raw = err instanceof Error ? err.message : String(err);
  let cleaned = raw;
  for (const secret of extraSecrets) {
    if (secret.length > 0) {
      cleaned = cleaned.split(secret).join('[REDACTED]');
    }
  }
  for (const pattern of SECRET_PATTERNS) {
    cleaned = pattern.source.startsWith('\\b([a-z]')
      ? cleaned.replace(pattern, '$1[REDACTED]@')
      : cleaned.replace(pattern, '[REDACTED]');
  }
  cleaned = cleaned.replace(/[\r\n]+/g, ' ').trim();
  if (cleaned.length > MAX_ERROR_LENGTH) {
    return `${cleaned.slice(0, MAX_ERROR_LENGTH)}...`;
  }
  return cleaned || 'Unknown error';
}
