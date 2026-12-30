const MAX_ERROR_LENGTH = 500;

const SECRET_PATTERNS: ReadonlyArray<{ regex: RegExp; replacement: string }> = [
  { regex: /\b(?:sk|rk)_(?:test|live)_[A-Za-z0-9_]+/g, replacement: '[REDACTED]' },
  { regex: /\bwhsec_[A-Za-z0-9_]+/g, replacement: '[REDACTED]' },
  { regex: /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, replacement: '[REDACTED]' },
  { regex: /\bv1=[A-Fa-f0-9]+/g, replacement: '[REDACTED]' },
  { regex: /\bstripe-signature\s*[:=]\s*[^\s,;]+/gi, replacement: '[REDACTED]' },
  { regex: /\bx-simulator-signature\s*[:=]\s*[^\s,;]+/gi, replacement: '[REDACTED]' },
  { regex: /\b([a-z][a-z0-9+.-]*:\/\/)[^@/\s]*:[^@/\s]+@/gi, replacement: '$1[REDACTED]@' },
  { regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, replacement: '[REDACTED]' },
  { regex: /\/tickets\/transfer\/[A-Za-z0-9_-]+/g, replacement: '/tickets/transfer/[REDACTED]' },
  { regex: /\bRRA1\.[A-Za-z0-9._-]+/g, replacement: '[REDACTED]' },
];

export interface SecretConfig {
  DATABASE_URL?: string;
  SMTP_URL?: string;
  AUTH_SECRET?: string;
  TICKET_SECRET?: string;
  PAYMENT_SIMULATOR_SECRET?: string;
  JOBS_SECRET?: string;
  REVALIDATE_SECRET?: string;
  BALLOT_SEED_KEY?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
}

function extractUrlSecrets(raw: string | undefined): string[] {
  if (!raw) return [];
  const out: string[] = [raw];
  try {
    const parsed = new URL(raw);
    if (parsed.password) {
      out.push(parsed.password);
      const decoded = decodeURIComponent(parsed.password);
      if (decoded !== parsed.password) out.push(decoded);
    }
  } catch {
    // Raw value is still redacted if URL parsing fails.
  }
  return out;
}

export function collectSecretsToRedact(config: SecretConfig): string[] {
  const candidates: string[] = [
    ...extractUrlSecrets(config.DATABASE_URL),
    ...extractUrlSecrets(config.SMTP_URL),
    config.AUTH_SECRET ?? '',
    config.TICKET_SECRET ?? '',
    config.PAYMENT_SIMULATOR_SECRET ?? '',
    config.JOBS_SECRET ?? '',
    config.REVALIDATE_SECRET ?? '',
    config.BALLOT_SEED_KEY ?? '',
    config.STRIPE_SECRET_KEY ?? '',
    config.STRIPE_WEBHOOK_SECRET ?? '',
  ];
  return [...new Set(candidates.filter((s) => s.length > 0))];
}

export function sanitizeErrorMessage(
  err: unknown,
  extraSecrets: readonly string[] = [],
): string {
  const raw = err instanceof Error ? err.message : String(err);
  let cleaned = raw;
  const sortedSecrets = [...extraSecrets].filter((s) => s.length > 0).sort((a, b) => b.length - a.length);
  for (const secret of sortedSecrets) {
    cleaned = cleaned.split(secret).join('[REDACTED]');
  }
  for (const { regex, replacement } of SECRET_PATTERNS) {
    cleaned = cleaned.replace(regex, replacement);
  }
  cleaned = cleaned.replace(/[\u0000-\u001F\u007F]+/g, ' ').trim();
  if (cleaned.length > MAX_ERROR_LENGTH) {
    return `${cleaned.slice(0, MAX_ERROR_LENGTH - 3)}...`;
  }
  return cleaned || 'Unknown error';
}
