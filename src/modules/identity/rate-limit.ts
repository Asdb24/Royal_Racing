import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isValidTrustedProxy, resolveClientIpFromXff } from '@/security/trusted-proxies';

export const EMAIL_QUOTA_WINDOW_MS = 60_000;
export const EMAIL_QUOTA_MAX = 5;
export const RATE_LIMITED_EMAIL_PATHS = new Set<string>([
  '/sign-in/email',
  '/sign-up/email',
  '/request-password-reset',
  '/send-verification-email',
]);

export interface QuotaRule {
  windowMs: number;
  max: number;
}

/** These ask for the current password, so somebody using a session they stole could guess it here. */
export const PASSWORD_CHECK_PATHS = new Set<string>(['/change-password', '/delete-user', '/verify-password']);
export const PASSWORD_CHECK_RULE: QuotaRule = { windowMs: 60_000, max: 5 };

/** Read on every page of a signed-in visitor, or guarded by a one-time token rather than IP alone. */
export const UNMETERED_PATHS = new Set<string>(['/get-session', '/reset-password', '/reset-password/:token']);

export const UNRESOLVED_IP_DEFAULT_RULE: QuotaRule = { windowMs: 60_000, max: 100 };
export const UNRESOLVED_IP_RULES: Readonly<Record<string, QuotaRule>> = {
  '/sign-in/email': { windowMs: 60_000, max: 20 },
  '/sign-up/email': { windowMs: 60_000, max: 20 },
  '/request-password-reset': { windowMs: 60_000, max: 5 },
  '/send-verification-email': { windowMs: 60_000, max: 5 },
};

interface RateLimitRule {
  window: number;
  max: number;
}

type RateLimitRuleResolver = (
  request: Request,
  currentRule: RateLimitRule,
) => RateLimitRule | false;

export function assertValidTrustedProxies(trustedProxies: readonly string[]): void {
  const invalid = trustedProxies.filter((entry) => !isValidTrustedProxy(entry));
  if (invalid.length > 0) {
    throw new Error(
      `Invalid TRUSTED_PROXIES entries: ${invalid.join(', ')}`,
    );
  }
}

export function hashEmailKey(
  path: string,
  rawEmail: string,
  ip?: string | null,
): string | null {
  const normalized = rawEmail.trim().toLowerCase();
  if (normalized.length === 0 || normalized.length > 254 || !normalized.includes('@')) {
    return null;
  }
  const keyInput = path === '/sign-in/email' && ip ? `${ip}\n${normalized}` : normalized;
  const digest = crypto.createHash('sha256').update(keyInput).digest('hex');
  return `email-rl:${path}:${digest}`;
}

export async function consumeQuota(
  db: Db,
  key: string,
  windowMs: number,
): Promise<number> {
  const id = crypto.randomUUID();
  const rows = await queryRows<{ count: number | string }>(
    db,
    sql`
      WITH now_ms AS (
        SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint AS ts
      )
      INSERT INTO rate_limits (id, key, count, last_request)
      SELECT ${id}, ${key}, 1, now_ms.ts FROM now_ms
      ON CONFLICT (key) DO UPDATE SET
        count = CASE
          WHEN (SELECT ts FROM now_ms) - rate_limits.last_request >= ${windowMs}
            THEN 1
          ELSE rate_limits.count + 1
        END,
        last_request = CASE
          WHEN (SELECT ts FROM now_ms) - rate_limits.last_request >= ${windowMs}
            THEN (SELECT ts FROM now_ms)
          ELSE rate_limits.last_request
        END
      RETURNING count
    `,
  );
  return Number(rows[0]?.count ?? 0);
}

export async function consumeEmailQuota(db: Db, key: string): Promise<number> {
  return consumeQuota(db, key, EMAIL_QUOTA_WINDOW_MS);
}

/**
 * Per-IP quota backed by `rate_limits`. When `TRUSTED_PROXIES` is empty or the
 * client IP cannot be resolved safely, fail open (returns `null`) to avoid
 * collapsing unrelated users behind a shared proxy into one bucket.
 */
export async function consumeIpQuota(
  db: Db,
  scope: string,
  xffHeader: string | null,
  trustedProxies: readonly string[],
  windowMs: number,
): Promise<number | null> {
  if (trustedProxies.length === 0) return null;
  const ip = resolveClientIpFromXff(xffHeader, trustedProxies);
  if (!ip) return null;
  const digest = crypto.createHash('sha256').update(`${scope}\n${ip}`).digest('hex');
  return consumeQuota(db, `ip-rl:${scope}:${digest}`, windowMs);
}

export function buildIpAddressConfig(trustedProxies: readonly string[]) {
  if (trustedProxies.length === 0) {
    return {
      ipAddressHeaders: [] as string[],
      disableIpTracking: true,
    };
  }
  return {
    ipAddressHeaders: ['x-forwarded-for'],
    trustedProxies: [...trustedProxies],
  };
}

function gateByResolvedIp(
  trustedProxies: readonly string[],
  rule?: RateLimitRule,
): RateLimitRuleResolver {
  return (request: Request, currentRule: RateLimitRule) => {
    const ip = resolveClientIpFromXff(request.headers.get('x-forwarded-for'), trustedProxies);
    if (!ip) return false;
    return rule ?? currentRule;
  };
}

export function buildRateLimitConfig(trustedProxies: readonly string[]) {
  if (trustedProxies.length === 0) {
    return {
      enabled: true,
      storage: 'database' as const,
      window: 60,
      max: 100,
    };
  }

  // Keep specific routes before '/**' because Better Auth matches customRules in insertion order.
  const customRules: Record<string, RateLimitRuleResolver> = {
    '/sign-in/email': gateByResolvedIp(trustedProxies, { window: 60, max: 5 }),
    '/sign-up/email': gateByResolvedIp(trustedProxies, { window: 60, max: 10 }),
    '/request-password-reset': gateByResolvedIp(trustedProxies, { window: 60, max: 5 }),
    '/send-verification-email': gateByResolvedIp(trustedProxies, { window: 60, max: 5 }),
    '/reset-password': gateByResolvedIp(trustedProxies, { window: 60, max: 5 }),
    '/change-password': gateByResolvedIp(trustedProxies, { window: 60, max: 5 }),
    '/delete-user': gateByResolvedIp(trustedProxies, { window: 60, max: 5 }),
    '/**': gateByResolvedIp(trustedProxies),
  };

  return {
    enabled: true,
    storage: 'database' as const,
    window: 60,
    max: 100,
    customRules,
  };
}
