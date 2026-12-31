import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import type { Db } from '@/db/client';
import { accounts, rateLimits, sessions, users, verifications } from '@/db/schema';
import { env } from '@/env';
import { logEvent } from '@/lib/logger';
import { isSuppressedDemoEmail, resetMail, verifyMail, type Mailer } from '@/modules/mail';
import { buildAuthBeforeHook } from './auth-hooks';
import { sendDuplicateSignUpNotice } from './duplicate-signup';
import type { Locale, Role } from './guards';
import {
  assertValidTrustedProxies,
  buildIpAddressConfig,
  buildRateLimitConfig,
} from './rate-limit';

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
