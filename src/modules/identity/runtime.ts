import type { Db } from '@/db/client';
import { env, isDemoMode } from '@/env';
import { createSmtpMailer, type Mailer } from '@/modules/mail';
import { createAuth, normalizeLocale, normalizeRole, type AuthInstance } from './auth';
import type { Viewer } from './guards';

export interface GetViewerOptions {
  secret?: string;
  siteUrl?: string;
  trustedProxies?: readonly string[];
}

type BackgroundRunner = (work: Promise<void>) => void;

const NOOP_MAILER: Mailer = { async send() {} };
let backgroundRunner: BackgroundRunner = (work) => {
  void work;
};

const authCache = new WeakMap<object, Map<string, AuthInstance>>();

export function registerAuthBackground(runner: BackgroundRunner): void {
  backgroundRunner = runner;
}

export function getSharedAuth(db: Db, opts: GetViewerOptions = {}): AuthInstance {
  const usesExplicitConfig = opts.secret !== undefined && opts.siteUrl !== undefined;
  const runtimeEnv = usesExplicitConfig ? undefined : env();
  const secret = opts.secret ?? runtimeEnv!.AUTH_SECRET;
  const siteUrl = opts.siteUrl ?? runtimeEnv!.SITE_URL;
  const trustedProxies = opts.trustedProxies ?? runtimeEnv?.TRUSTED_PROXIES ?? [];
  const normalizedProxies = [...trustedProxies].sort();
  const smtpUrl = runtimeEnv?.SMTP_URL ?? '';
  const mailFrom = runtimeEnv?.MAIL_FROM ?? '';

  const key = JSON.stringify([secret, siteUrl, normalizedProxies, smtpUrl, mailFrom]);
  let byKey = authCache.get(db);
  if (!byKey) {
    byKey = new Map<string, AuthInstance>();
    authCache.set(db, byKey);
  }

  let instance = byKey.get(key);
  if (!instance) {
    const mailer = runtimeEnv
      ? createSmtpMailer({ smtpUrl: runtimeEnv.SMTP_URL, from: runtimeEnv.MAIL_FROM })
      : NOOP_MAILER;
    instance = createAuth({
      db,
      mailer,
      background: (work) => backgroundRunner(work),
      secret,
      siteUrl,
      trustedProxies: normalizedProxies,
    });
    byKey.set(key, instance);
  }

  return instance;
}

export async function getViewer(
  db: Db,
  headers: Headers,
  opts: GetViewerOptions = {},
): Promise<Viewer | null> {
  const auth = getSharedAuth(db, opts);
  const result = await auth.api.getSession({ headers });
  if (!result?.user) return null;
  const user = result.user as {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    role?: unknown;
    locale?: unknown;
    isDemo?: unknown;
    demoKind?: unknown;
    demoExpiresAt?: unknown;
  };
  const isDemo = user.isDemo === true;
  if (isDemo) {
    if (!isDemoMode()) return null;
    if (!user.demoExpiresAt) return null;
    const expiresMs = new Date(user.demoExpiresAt as Date | string).getTime();
    if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
      return null;
    }
  }
  const demoKind =
    user.demoKind === 'customer' || user.demoKind === 'gate' || user.demoKind === 'admin'
      ? user.demoKind
      : null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerified: user.emailVerified,
    role: normalizeRole(user.role),
    locale: normalizeLocale(user.locale),
    isDemo,
    demoKind,
  };
}
