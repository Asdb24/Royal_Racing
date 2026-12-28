import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isValidTrustedProxy, resolveClientIpFromXff } from '@/security/trusted-proxies';

export const EMAIL_QUOTA_WINDOW_MS = 60_000;
export const EMAIL_QUOTA_MAX = 5;
export const RATE_LIMITED_EMAIL_PATHS = new Set<string>([
  '/sign-in/email',
  '/request-password-reset',
  '/send-verification-email',
]);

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

export function hashEmailKey(path: string, rawEmail: string): string | null {
  const normalized = rawEmail.trim().toLowerCase();
  if (normalized.length === 0 || normalized.length > 254 || !normalized.includes('@')) {
    return null;
  }
  const digest = crypto.createHash('sha256').update(normalized).digest('hex');
  return `email-rl:${path}:${digest}`;
}

export async function consumeEmailQuota(db: Db, key: string): Promise<number> {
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
          WHEN (SELECT ts FROM now_ms) - rate_limits.last_request >= ${EMAIL_QUOTA_WINDOW_MS}
            THEN 1
          ELSE rate_limits.count + 1
        END,
        last_request = CASE
          WHEN (SELECT ts FROM now_ms) - rate_limits.last_request >= ${EMAIL_QUOTA_WINDOW_MS}
            THEN (SELECT ts FROM now_ms)
          ELSE rate_limits.last_request
        END
      RETURNING count
    `,
  );
  return Number(rows[0]?.count ?? 0);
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
