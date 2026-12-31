import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { deleteSessionCookie } from 'better-auth/cookies';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isDemoAccountActive } from '@/lib/demo-active';
import { resolveClientIpFromXff } from '@/security/trusted-proxies';
import {
  EMAIL_QUOTA_MAX,
  EMAIL_QUOTA_WINDOW_MS,
  PASSWORD_CHECK_PATHS,
  PASSWORD_CHECK_RULE,
  RATE_LIMITED_EMAIL_PATHS,
  UNMETERED_PATHS,
  UNRESOLVED_IP_DEFAULT_RULE,
  UNRESOLVED_IP_RULES,
  consumeQuota,
  hashEmailKey,
  type QuotaRule,
} from './rate-limit';

const VALID_LOCALES = new Set<string>(['en', 'ja', 'vi']);
const DEMO_BLOCKED_AUTH_PATHS = new Set<string>([
  '/change-password',
  '/set-password',
  '/delete-user',
  '/change-email',
]);
// Unauthenticated flows and /sign-out must remain usable even when a stale demo cookie is present.
const DEMO_EXEMPT_AUTH_PATHS = new Set<string>([
  '/sign-out',
  '/sign-in/email',
  '/sign-in/social',
  '/sign-up/email',
  '/request-password-reset',
  '/reset-password',
  '/reset-password/:token',
  '/verify-email',
  '/send-verification-email',
  '/ok',
  '/error',
  '/callback/:id',
]);

type AuthHookCtx = Parameters<typeof getSessionFromCtx>[0] & {
  path: string;
  body?: unknown;
  headers?: Headers;
  request?: Request;
  responseHeaders?: Headers;
  context: { session?: unknown; responseHeaders?: Headers };
};

async function enforceQuota(db: Db, key: string, rule: QuotaRule): Promise<void> {
  if ((await consumeQuota(db, key, rule.windowMs)) > rule.max) {
    throw new APIError('TOO_MANY_REQUESTS', {
      message: 'Too many attempts. Please try again in a minute.',
    });
  }
}

async function isStoredDemoUserActive(db: Db, userId: string): Promise<boolean> {
  const [row] = await queryRows<{
    is_demo: boolean;
    demo_expires_at: Date | string | null;
    db_now: Date | string;
  }>(
    db,
    sql`SELECT is_demo, demo_expires_at, clock_timestamp() AS db_now FROM users WHERE id = ${userId}`,
  );
  return Boolean(
    row && isDemoAccountActive({ isDemo: Boolean(row.is_demo), demoExpiresAt: row.demo_expires_at }, row.db_now),
  );
}

async function inspectDemoSession(
  db: Db,
  ctx: AuthHookCtx,
): Promise<{ clearedGetSession: boolean; userId: string | null }> {
  const cookie = ctx.headers?.get('cookie') ?? ctx.request?.headers.get('cookie') ?? '';
  if (DEMO_EXEMPT_AUTH_PATHS.has(ctx.path) || !cookie.trim()) {
    return { clearedGetSession: false, userId: null };
  }
  const sessionCtx = !ctx.headers?.get('cookie') && ctx.request?.headers ? { ...ctx, headers: ctx.request.headers } : ctx;
  const session = await getSessionFromCtx(sessionCtx, { disableRefresh: true });
  // Reset cached session so valid real-user requests still get normal downstream session refresh.
  ctx.context.session = null;
  if (!session) return { clearedGetSession: false, userId: null };

  const user = session.user as { id: string; isDemo?: unknown };
  if (user.isDemo === true) {
    if (!(await isStoredDemoUserActive(db, user.id))) {
      deleteSessionCookie(ctx);
      if (ctx.path === '/get-session') {
        return { clearedGetSession: true, userId: null };
      }
      throw new APIError(
        'UNAUTHORIZED',
        { message: 'Demo session is no longer active.' },
        ctx.responseHeaders ?? ctx.context.responseHeaders,
      );
    }
    if (DEMO_BLOCKED_AUTH_PATHS.has(ctx.path)) {
      throw new APIError('FORBIDDEN', {
        message: 'This action is disabled for demo accounts.',
      });
    }
  }
  return { clearedGetSession: false, userId: user.id };
}

export function buildAuthBeforeHook(db: Db, trustedProxies: readonly string[]) {
  return createAuthMiddleware(async (ctx) => {
    const hookCtx = ctx as AuthHookCtx;
    const demoState = await inspectDemoSession(db, hookCtx);
    if (demoState.clearedGetSession) {
      return { context: { headers: new Headers([['cookie', '']]) } };
    }
    const body = hookCtx.body as { email?: unknown; locale?: unknown } | undefined;
    if (
      (hookCtx.path === '/sign-up/email' || hookCtx.path === '/update-user') &&
      body?.locale !== undefined &&
      (typeof body.locale !== 'string' || !VALID_LOCALES.has(body.locale))
    ) {
      throw new APIError('BAD_REQUEST', { message: 'Invalid locale.' });
    }
    const xff =
      hookCtx.headers?.get('x-forwarded-for') ??
      hookCtx.request?.headers.get('x-forwarded-for') ??
      null;
    const ip = trustedProxies.length > 0 ? resolveClientIpFromXff(xff, trustedProxies) : null;
    if (PASSWORD_CHECK_PATHS.has(hookCtx.path) && demoState.userId) {
      await enforceQuota(db, `user-rl:${hookCtx.path}:${demoState.userId}`, PASSWORD_CHECK_RULE);
    } else if (trustedProxies.length > 0 && !ip && !UNMETERED_PATHS.has(hookCtx.path)) {
      const rule = UNRESOLVED_IP_RULES[hookCtx.path] ?? UNRESOLVED_IP_DEFAULT_RULE;
      await enforceQuota(db, `unresolved-ip-rl:${hookCtx.path}`, rule);
    }
    if (!RATE_LIMITED_EMAIL_PATHS.has(hookCtx.path) || typeof body?.email !== 'string') {
      return;
    }
    const key = hashEmailKey(hookCtx.path, body.email, ip);
    if (!key) return;
    await enforceQuota(db, key, { windowMs: EMAIL_QUOTA_WINDOW_MS, max: EMAIL_QUOTA_MAX });
  });
}
