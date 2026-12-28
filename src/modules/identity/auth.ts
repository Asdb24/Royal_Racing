import crypto from 'node:crypto';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { accounts, rateLimits, sessions, users, verifications } from '@/db/schema';
import { env } from '@/env';
import { releaseUserHolds } from '@/modules/booking';
import { resetMail, verifyMail, type Mailer } from '@/modules/mail';
import type { Locale, Role, Viewer } from './guards';

const EMAIL_QUOTA_WINDOW_MS = 60_000;
const EMAIL_QUOTA_MAX = 5;
const VALID_LOCALES = new Set<string>(['en', 'ja', 'vi']);
const RATE_LIMITED_EMAIL_PATHS = new Set<string>([
  '/sign-in/email',
  '/request-password-reset',
  '/send-verification-email',
]);

export interface AuthDeps {
  db: Db;
  mailer: Mailer;
  background: (work: Promise<void>) => void;
  secret?: string;
  siteUrl?: string;
  trustedProxies?: readonly string[];
  beforeDeleteUser?: (userId: string) => Promise<void>;
}

export interface GetViewerOptions {
  secret?: string;
  siteUrl?: string;
}

function normalizeLocale(value: unknown): Locale {
  if (value === 'ja' || value === 'vi') return value;
  return 'en';
}

function normalizeRole(value: unknown): Role {
  if (value === 'admin' || value === 'gate') return value;
  return 'customer';
}

function hashEmailKey(path: string, rawEmail: string): string | null {
  const normalized = rawEmail.trim().toLowerCase();
  if (normalized.length === 0 || normalized.length > 254 || !normalized.includes('@')) {
    return null;
  }
  const digest = crypto.createHash('sha256').update(normalized).digest('hex');
  return `email-rl:${path}:${digest}`;
}

async function consumeEmailQuota(db: Db, key: string): Promise<number> {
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

function buildAuthBeforeHook(db: Db) {
  return createAuthMiddleware(async (ctx: { path: string; body?: unknown }) => {
    const body = ctx.body as { email?: unknown; locale?: unknown } | undefined;
    if (
      (ctx.path === '/sign-up/email' || ctx.path === '/update-user') &&
      body?.locale !== undefined &&
      (typeof body.locale !== 'string' || !VALID_LOCALES.has(body.locale))
    ) {
      throw new APIError('BAD_REQUEST', { message: 'Invalid locale.' });
    }
    if (!RATE_LIMITED_EMAIL_PATHS.has(ctx.path) || typeof body?.email !== 'string') {
      return;
    }
    const key = hashEmailKey(ctx.path, body.email);
    if (!key) return;
    if ((await consumeEmailQuota(db, key)) > EMAIL_QUOTA_MAX) {
      throw new APIError('TOO_MANY_REQUESTS', {
        message: 'Too many attempts. Please try again in a minute.',
      });
    }
  });
}

function buildIpAddressConfig(trustedProxies: readonly string[]) {
  if (trustedProxies.length === 0) {
    return { ipAddressHeaders: [] as string[] };
  }
  return { ipAddressHeaders: ['x-forwarded-for', 'x-real-ip'] };
}

function dispatchMail(deps: AuthDeps, to: string, content: { subject: string; text: string; html: string }) {
  const work = Promise.resolve()
    .then(() => deps.mailer.send({ to, ...content }))
    .catch((err: unknown) => {
      console.error('Failed to send auth email:', err instanceof Error ? err.message : err);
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

function buildUserConfig(deps: AuthDeps) {
  return {
    additionalFields: {
      role: { type: 'string' as const, required: false, defaultValue: 'customer', input: false },
      locale: { type: 'string' as const, required: false, defaultValue: 'en', input: true },
    },
    deleteUser: {
      enabled: true,
      beforeDelete: async (user: { id: string }) => {
        const { alreadyDeleting } = await releaseUserHolds(deps.db, user.id, { markDeleting: true });
        if (deps.beforeDeleteUser) {
          try {
            await deps.beforeDeleteUser(user.id);
          } catch (err) {
            if (!alreadyDeleting) {
              await deps.db.execute(sql`UPDATE users SET deleting = false WHERE id = ${user.id}`);
            }
            throw err;
          }
        }
      },
    },
  };
}

function buildRateLimitConfig() {
  return {
    enabled: true,
    storage: 'database' as const,
    window: 60,
    max: 100,
    customRules: {
      '/sign-in/email': { window: 60, max: 5 },
      '/sign-up/email': { window: 60, max: 10 },
      '/request-password-reset': { window: 60, max: 5 },
      '/send-verification-email': { window: 60, max: 5 },
    },
  };
}

export function createAuth(deps: AuthDeps) {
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
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: mailCallbacks.sendVerificationEmail,
    },
    user: buildUserConfig(deps),
    rateLimit: buildRateLimitConfig(),
    advanced: { ipAddress: buildIpAddressConfig(deps.trustedProxies ?? []) },
    hooks: { before: buildAuthBeforeHook(deps.db) },
  });
}

const NOOP_MAILER: Mailer = { async send() {} };

export async function getViewer(
  db: Db,
  headers: Headers,
  opts: GetViewerOptions = {},
): Promise<Viewer | null> {
  const auth = createAuth({
    db,
    mailer: NOOP_MAILER,
    background: () => {},
    secret: opts.secret,
    siteUrl: opts.siteUrl,
  });
  const result = await auth.api.getSession({ headers });
  if (!result?.user) return null;
  const user = result.user as {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    role?: unknown;
    locale?: unknown;
  };
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerified: user.emailVerified,
    role: normalizeRole(user.role),
    locale: normalizeLocale(user.locale),
  };
}
