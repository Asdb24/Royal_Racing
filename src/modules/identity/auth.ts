import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import type { Db } from '@/db/client';
import { accounts, rateLimits, sessions, users, verifications } from '@/db/schema';
import { env } from '@/env';
import { logEvent } from '@/lib/logger';
import { isSuppressedDemoEmail, resetMail, verifyMail, type Mailer } from '@/modules/mail';
import { resolveClientIpFromXff } from '@/security/trusted-proxies';
import { sendDuplicateSignUpNotice } from './duplicate-signup';
import type { Locale, Role } from './guards';
import {
  EMAIL_QUOTA_MAX,
  EMAIL_QUOTA_WINDOW_MS,
  PASSWORD_CHECK_PATHS,
  PASSWORD_CHECK_RULE,
  RATE_LIMITED_EMAIL_PATHS,
  UNMETERED_PATHS,
  UNRESOLVED_IP_DEFAULT_RULE,
  UNRESOLVED_IP_RULES,
  assertValidTrustedProxies,
  buildIpAddressConfig,
  buildRateLimitConfig,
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

export interface AuthDeps {
  db: Db;
  mailer: Mailer;
  background: (work: Promise<void>) => void;
  secret?: string;
  siteUrl?: string;
  trustedProxies?: readonly string[];
}

export function normalizeLocale(value: unknown): Locale {
  if (value === 'ja' || value === 'vi') return value;
  return 'en';
}

export function normalizeRole(value: unknown): Role {
  if (value === 'admin' || value === 'gate') return value;
  return 'customer';
}

async function enforceQuota(db: Db, key: string, rule: QuotaRule): Promise<void> {
  if ((await consumeQuota(db, key, rule.windowMs)) > rule.max) {
    throw new APIError('TOO_MANY_REQUESTS', {
      message: 'Too many attempts. Please try again in a minute.',
    });
  }
}

async function assertNotDemoBlockedPath(
  ctx: Parameters<typeof getSessionFromCtx>[0] & { path: string },
) {
  if (!DEMO_BLOCKED_AUTH_PATHS.has(ctx.path)) return;
  const session = await getSessionFromCtx(ctx);
  if ((session?.user as { isDemo?: unknown } | undefined)?.isDemo === true) {
    throw new APIError('FORBIDDEN', {
      message: 'This action is disabled for demo accounts.',
    });
  }
}

function buildAuthBeforeHook(db: Db, trustedProxies: readonly string[]) {
  return createAuthMiddleware(
    async (ctx) => {
      await assertNotDemoBlockedPath(ctx);
      const body = ctx.body as { email?: unknown; locale?: unknown } | undefined;
      if (
        (ctx.path === '/sign-up/email' || ctx.path === '/update-user') &&
        body?.locale !== undefined &&
        (typeof body.locale !== 'string' || !VALID_LOCALES.has(body.locale))
      ) {
        throw new APIError('BAD_REQUEST', { message: 'Invalid locale.' });
      }
      const xff =
        ctx.headers?.get('x-forwarded-for') ??
        ctx.request?.headers.get('x-forwarded-for') ??
        null;
      const ip = trustedProxies.length > 0 ? resolveClientIpFromXff(xff, trustedProxies) : null;
      const session = PASSWORD_CHECK_PATHS.has(ctx.path) ? await getSessionFromCtx(ctx) : null;
      if (session) {
        await enforceQuota(db, `user-rl:${ctx.path}:${session.user.id}`, PASSWORD_CHECK_RULE);
      } else if (trustedProxies.length > 0 && !ip && !UNMETERED_PATHS.has(ctx.path)) {
        const rule = UNRESOLVED_IP_RULES[ctx.path] ?? UNRESOLVED_IP_DEFAULT_RULE;
        await enforceQuota(db, `unresolved-ip-rl:${ctx.path}`, rule);
      }
      if (!RATE_LIMITED_EMAIL_PATHS.has(ctx.path) || typeof body?.email !== 'string') {
        return;
      }
      const key = hashEmailKey(ctx.path, body.email, ip);
      if (!key) return;
      await enforceQuota(db, key, { windowMs: EMAIL_QUOTA_WINDOW_MS, max: EMAIL_QUOTA_MAX });
    },
  );
}

function dispatchMail(
  deps: AuthDeps,
  to: string,
  content: { subject: string; text: string; html: string },
) {
  if (isSuppressedDemoEmail(to)) return;
  const work = Promise.resolve()
    .then(() => deps.mailer.send({ to, ...content }))
    .catch((err: unknown) => {
      logEvent('error', 'auth.mail_send_failed', {
        errorName: err instanceof Error ? err.name : 'UnknownError',
      });
    });
  deps.background(work);
}

function buildMailCallbacks(deps: AuthDeps) {
  return {
    async sendResetPassword(payload: { user: { name: string; email: string; locale?: unknown }; url: string }) {
      dispatchMail(
        deps,
        payload.user.email,
        resetMail(normalizeLocale(payload.user.locale), { name: payload.user.name, url: payload.url }),
      );
    },
    async sendVerificationEmail(payload: { user: { name: string; email: string; locale?: unknown }; url: string }) {
      dispatchMail(
        deps,
        payload.user.email,
        verifyMail(normalizeLocale(payload.user.locale), { name: payload.user.name, url: payload.url }),
      );
    },
  };
}

function buildUserConfig() {
  return {
    additionalFields: {
      role: { type: 'string' as const, required: false, defaultValue: 'customer', input: false },
      locale: { type: 'string' as const, required: false, defaultValue: 'en', input: true },
      isDemo: { type: 'boolean' as const, required: false, defaultValue: false, input: false },
      demoKind: { type: 'string' as const, required: false, input: false },
      demoExpiresAt: { type: 'date' as const, required: false, input: false },
    },
    deleteUser: {
      enabled: true,
    },
  };
}

export function createAuth(deps: AuthDeps) {
  const trustedProxies = deps.trustedProxies ?? [];
  assertValidTrustedProxies(trustedProxies);

  const mailCallbacks = buildMailCallbacks(deps);
  const secret = deps.secret ?? env().AUTH_SECRET;
  const siteUrl = deps.siteUrl ?? env().SITE_URL;

  return betterAuth({
    secret,
    baseURL: siteUrl,
    basePath: '/api/auth',
    telemetry: { enabled: false },
    database: drizzleAdapter(deps.db, {
      provider: 'pg',
      transaction: true,
      schema: {
        user: users,
        session: sessions,
        account: accounts,
        verification: verifications,
        rateLimit: rateLimits,
      },
    }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 10,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: mailCallbacks.sendResetPassword,
      async onExistingUserSignUp({ user }) {
        const storedLocale = (user as { locale?: unknown }).locale;
        await sendDuplicateSignUpNotice(deps.db, deps, {
          email: user.email,
          name: user.name,
          locale: storedLocale,
          siteUrl,
        });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: mailCallbacks.sendVerificationEmail,
    },
    user: buildUserConfig(),
    rateLimit: buildRateLimitConfig(trustedProxies),
    advanced: { ipAddress: buildIpAddressConfig(trustedProxies) },
    hooks: { before: buildAuthBeforeHook(deps.db, trustedProxies) },
  });
}

export type AuthInstance = ReturnType<typeof createAuth>;
