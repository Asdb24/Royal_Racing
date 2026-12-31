import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { sessions, users } from '@/db/schema';
import { consumeQuota, type Locale, type Result } from '@/modules/identity';
import {
  UNRESOLVED_PROXY_KEY,
  canonicalizeIp,
  toRateLimitIpKey,
} from '@/security/trusted-proxies';
import type { DemoRole, DemoSignInError, DemoSignInInput, DemoSignInSuccess } from './types';

const DEMO_SIGN_IN_LOCK_KEY = 7281910;
const DEFAULT_MAX_REQUESTS_PER_IP = 10;
const DEFAULT_MAX_REQUESTS_FROM_UNKNOWN = 200;
const DEFAULT_IP_WINDOW_MS = 10 * 60_000;
export const DEFAULT_MAX_ACTIVE_SESSIONS = 5000;
export const DEFAULT_MAX_ACTIVE_SESSIONS_PER_IP = 20;
const DEFAULT_SESSION_TTL_HOURS = 24;
const UNKNOWN_IP = 'direct';
const DEMO_ROLES = new Set<string>(['customer', 'gate', 'admin']);

const DEMO_NAMES: Record<DemoRole, string> = {
  customer: 'Demo Visitor',
  gate: 'Demo Gate Staff',
  admin: 'Demo Admin',
};

function isDemoRole(value: string): value is DemoRole {
  return DEMO_ROLES.has(value);
}

function resolveDemoIp(
  rawIp: string | null | undefined,
  trustedProxiesConfigured = false,
): { sessionIp: string; bucketKey: string } {
  const canonical = canonicalizeIp(rawIp);
  if (canonical) {
    return { sessionIp: canonical, bucketKey: toRateLimitIpKey(canonical)! };
  }
  if (trustedProxiesConfigured) {
    return { sessionIp: UNRESOLVED_PROXY_KEY, bucketKey: UNRESOLVED_PROXY_KEY };
  }
  const trimmed = (rawIp ?? '').trim().toLowerCase();
  const fallback = trimmed || UNKNOWN_IP;
  return { sessionIp: fallback, bucketKey: fallback };
}

function hashIpKey(normalizedIp: string): string {
  const digest = crypto.createHash('sha256').update(normalizedIp).digest('hex');
  return `demo-rl:${digest}`;
}

export function signRawSessionCookieValue(token: string, secret: string): string {
  const signature = crypto.createHmac('sha256', secret).update(token).digest('base64');
  return `${token}.${signature}`;
}

export function signSessionCookieValue(token: string, secret: string): string {
  return encodeURIComponent(signRawSessionCookieValue(token, secret));
}

async function createDemoUser(
  tdb: Db,
  role: DemoRole,
  locale: Locale,
  expiresAt: Date,
): Promise<string> {
  const id = `demo-${role}-${crypto.randomUUID()}`;
  const email = `demo-${role}-${crypto.randomBytes(12).toString('hex')}@demo.royal-racing.invalid`;
  await tdb.insert(users).values({
    id,
    name: DEMO_NAMES[role],
    email,
    emailVerified: true,
    role,
    locale,
    isDemo: true,
    demoKind: role,
    demoExpiresAt: expiresAt,
  });
  return id;
}

class DemoSessionCapError extends Error {
  readonly code: 'TOO_MANY_SESSIONS' | 'TOO_MANY_SESSIONS_FOR_IP';
  constructor(code: 'TOO_MANY_SESSIONS' | 'TOO_MANY_SESSIONS_FOR_IP') {
    super(code);
    this.code = code;
  }
}

async function countActiveDemoSessionsForBucket(
  tdb: Db,
  bucketKey: string,
  replacingId: string | null,
): Promise<number> {
  if (bucketKey === UNRESOLVED_PROXY_KEY || toRateLimitIpKey(bucketKey) === null) {
    const [row] = await queryRows<{ c: number }>(
      tdb,
      sql`
        SELECT count(*)::int AS c
        FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE u.is_demo = true
          AND s.expires_at > clock_timestamp()
          AND s.ip_address = ${bucketKey}
          AND (${replacingId}::text IS NULL OR s.user_id <> ${replacingId}::text)
      `,
    );
    return Number(row?.c ?? 0);
  }
  const rows = await queryRows<{ ip_address: string }>(
    tdb,
    sql`
      SELECT s.ip_address
      FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE u.is_demo = true
        AND s.expires_at > clock_timestamp()
        AND (s.ip_address = ${bucketKey} OR s.ip_address LIKE '%:%')
        AND (${replacingId}::text IS NULL OR s.user_id <> ${replacingId}::text)
    `,
  );
  return rows.filter((row) => toRateLimitIpKey(row.ip_address) === bucketKey).length;
}

async function assertDemoSessionCaps(
  tdb: Db,
  bucketKey: string,
  replacingId: string | null,
  limits: { maxActiveSessions: number; maxActiveSessionsPerIp: number },
): Promise<void> {
  // Without a trusted proxy header every visitor shares one name, so a cap on it would lock everyone out.
  if (bucketKey !== UNKNOWN_IP) {
    const activeForBucket = await countActiveDemoSessionsForBucket(tdb, bucketKey, replacingId);
    if (activeForBucket >= limits.maxActiveSessionsPerIp) {
      throw new DemoSessionCapError('TOO_MANY_SESSIONS_FOR_IP');
    }
  }
  const [activeRow] = await queryRows<{ c: number }>(
    tdb,
    sql`
      SELECT count(*)::int AS c
      FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE u.is_demo = true
        AND s.expires_at > clock_timestamp()
        AND (${replacingId}::text IS NULL OR s.user_id <> ${replacingId}::text)
    `,
  );
  if (Number(activeRow?.c ?? 0) >= limits.maxActiveSessions) {
    throw new DemoSessionCapError('TOO_MANY_SESSIONS');
  }
}

async function insertDemoSession(
  tdb: Db,
  input: DemoSignInInput,
  role: DemoRole,
  ip: { sessionIp: string; bucketKey: string },
  limits: { maxActiveSessions: number; maxActiveSessionsPerIp: number; maxAgeSeconds: number },
) {
  await tdb.execute(sql`SELECT pg_advisory_xact_lock(${DEMO_SIGN_IN_LOCK_KEY})`);
  const replacingId = input.replacingDemoUserId?.trim() || null;
  await assertDemoSessionCaps(tdb, ip.bucketKey, replacingId, limits);
  if (replacingId) {
    await tdb.execute(sql`
      DELETE FROM sessions
      WHERE user_id = ${replacingId}
        AND EXISTS (SELECT 1 FROM users WHERE id = ${replacingId} AND is_demo = true)
    `);
  }
  const [clockRow] = await queryRows<{ now: Date | string }>(
    tdb,
    sql`SELECT clock_timestamp() AS now`,
  );
  const now = new Date(clockRow!.now);
  const expiresAt = new Date(now.getTime() + limits.maxAgeSeconds * 1000);
  const userId = await createDemoUser(tdb, role, input.locale, expiresAt);
  const sessionToken = crypto.randomBytes(32).toString('base64url');
  await tdb.insert(sessions).values({
    id: crypto.randomUUID(),
    userId,
    token: sessionToken,
    expiresAt,
    ipAddress: ip.sessionIp,
    userAgent: input.userAgent?.slice(0, 500) ?? null,
    createdAt: now,
    updatedAt: now,
  });
  return { userId, sessionToken, expiresAt };
}

export async function signInDemoRole(
  db: Db,
  input: DemoSignInInput,
): Promise<Result<DemoSignInSuccess, DemoSignInError>> {
  if (!input.demoMode) return { ok: false, error: 'DEMO_MODE_DISABLED' };
  if (!isDemoRole(input.role)) return { ok: false, error: 'INVALID_ROLE' };
  const role = input.role;
  const resolvedIp = resolveDemoIp(input.clientIp, input.trustedProxiesConfigured === true);
  const maxPerIp =
    input.maxRequestsPerIp ??
    (resolvedIp.bucketKey === UNKNOWN_IP ? DEFAULT_MAX_REQUESTS_FROM_UNKNOWN : DEFAULT_MAX_REQUESTS_PER_IP);
  const hits = await consumeQuota(db, hashIpKey(resolvedIp.bucketKey), input.ipWindowMs ?? DEFAULT_IP_WINDOW_MS);
  if (hits > maxPerIp) return { ok: false, error: 'RATE_LIMITED' };

  const limits = {
    maxActiveSessions: input.maxActiveSessions ?? DEFAULT_MAX_ACTIVE_SESSIONS,
    maxActiveSessionsPerIp: input.maxActiveSessionsPerIp ?? DEFAULT_MAX_ACTIVE_SESSIONS_PER_IP,
    maxAgeSeconds: Math.max(60, Math.round((input.sessionTtlHours ?? DEFAULT_SESSION_TTL_HOURS) * 3600)),
  };
  const cookieSecure = input.siteUrl.startsWith('https://');
  const cookieName = cookieSecure ? '__Secure-better-auth.session_token' : 'better-auth.session_token';

  try {
    const created = await db.transaction((tx) =>
      insertDemoSession(tx as unknown as Db, input, role, resolvedIp, limits),
    );
    const rawSignedCookieValue = signRawSessionCookieValue(created.sessionToken, input.authSecret);
    return {
      ok: true,
      value: {
        userId: created.userId,
        role,
        sessionToken: created.sessionToken,
        cookieName,
        rawSignedCookieValue,
        signedCookieValue: encodeURIComponent(rawSignedCookieValue),
        cookieSecure,
        maxAgeSeconds: limits.maxAgeSeconds,
        expiresAt: created.expiresAt,
      },
    };
  } catch (err) {
    if (err instanceof DemoSessionCapError) return { ok: false, error: err.code };
    throw err;
  }
}
