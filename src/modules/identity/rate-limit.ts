import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import {
  normalizeTrustedProxies,
  resolveClientIpFromXff,
  resolveRateLimitIpKeyFromXff,
  toRateLimitIpKey,
} from '@/security/trusted-proxies';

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

/**
 * Better Auth prunes the shared `rate_limits` table and keeps rows only for its
 * longest fixed window. This rule names no real route; it makes that window long
 * enough for the site's own limits, which run for up to an hour.
 */
/** Has no leading slash, so no request path can ever match it. */
const RATE_LIMIT_RETENTION_RULE = 'rate-limit-retention';
export const RATE_LIMIT_RETENTION_SECONDS = 86_400;

interface RateLimitRule {
  window: number;
  max: number;
}

type RateLimitRuleResolver = (
  request: Request,
  currentRule: RateLimitRule,
) => RateLimitRule | false;

export function assertValidTrustedProxies(trustedProxies: readonly string[]): void {
  normalizeTrustedProxies(trustedProxies);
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
  const ipKey = path === '/sign-in/email' && ip ? (toRateLimitIpKey(ip) ?? ip.trim().toLowerCase()) : null;
  const keyInput = ipKey ? `${ipKey}\n${normalized}` : normalized;
  const digest = crypto.createHash('sha256').update(keyInput).digest('hex');
  return `email-rl:${path}:${digest}`;
}

export async function consumeQuotaWithWindow(
  db: Db,
  key: string,
  windowMs: number,
): Promise<{ count: number; retryAfterSeconds: number }> {
  const id = crypto.randomUUID();
  const rows = await queryRows<{
    count: number | string;
    last_request: number | string;
    now_ts: number | string;
  }>(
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
      RETURNING count, last_request, (SELECT ts FROM now_ms) AS now_ts
    `,
  );
  const row = rows[0];
  const count = Number(row?.count ?? 0);
  const lastRequest = Number(row?.last_request ?? 0);
  const nowTs = Number(row?.now_ts ?? lastRequest);
  const remainingMs = Math.max(0, lastRequest + windowMs - nowTs);
  return { count, retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)) };
}

export async function consumeQuota(
  db: Db,
  key: string,
  windowMs: number,
): Promise<number> {
  const res = await consumeQuotaWithWindow(db, key, windowMs);
  return res.count;
}

export async function consumeEmailQuota(db: Db, key: string): Promise<number> {
  return consumeQuota(db, key, EMAIL_QUOTA_WINDOW_MS);
}

/**
 * Per-IP quota backed by `rate_limits`. When `TRUSTED_PROXIES` is empty,
 * returns `null` so unrelated visitors are not collapsed into one bucket.
 * When `TRUSTED_PROXIES` is configured, IPv6 addresses are grouped by `/64`,
 * IPv4-mapped IPv6 addresses unwrap to IPv4, and unresolvable `x-forwarded-for`
 * headers share the `unresolved-proxy` bucket instead of bypassing limits.
 */
export async function consumeIpQuota(
  db: Db,
  scope: string,
  xffHeader: string | null,
  trustedProxies: readonly string[],
  windowMs: number,
): Promise<number | null> {
  if (trustedProxies.length === 0) return null;
  const ipKey = resolveRateLimitIpKeyFromXff(xffHeader, trustedProxies)!;
  const digest = crypto.createHash('sha256').update(`${scope}\n${ipKey}`).digest('hex');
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
    trustedProxies: normalizeTrustedProxies(trustedProxies),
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
  const normalizedProxies = normalizeTrustedProxies(trustedProxies);

  // Keep specific routes before '/**' because Better Auth matches customRules in insertion order.
  const customRules: Record<string, RateLimitRule | RateLimitRuleResolver> = {
    [RATE_LIMIT_RETENTION_RULE]: { window: RATE_LIMIT_RETENTION_SECONDS, max: 100 },
    '/sign-in/email': gateByResolvedIp(normalizedProxies, { window: 60, max: 5 }),
    '/sign-up/email': gateByResolvedIp(normalizedProxies, { window: 60, max: 10 }),
    '/request-password-reset': gateByResolvedIp(normalizedProxies, { window: 60, max: 5 }),
    '/send-verification-email': gateByResolvedIp(normalizedProxies, { window: 60, max: 5 }),
    '/reset-password': gateByResolvedIp(normalizedProxies, { window: 60, max: 5 }),
    '/change-password': gateByResolvedIp(normalizedProxies, { window: 60, max: 5 }),
    '/delete-user': gateByResolvedIp(normalizedProxies, { window: 60, max: 5 }),
    '/**': gateByResolvedIp(normalizedProxies),
  };

  return {
    enabled: true,
    storage: 'database' as const,
    window: 60,
    max: 100,
    customRules,
  };
}
