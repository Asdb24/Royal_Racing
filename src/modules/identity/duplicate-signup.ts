import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { users } from '@/db/schema';
import { localizedPath } from '@/i18n/paths';
import { logEvent } from '@/lib/logger';
import { duplicateSignUpMail, type Mailer, type MailLocale } from '@/modules/mail';
import { consumeQuota } from './rate-limit';

export const DUPLICATE_NOTICE_WINDOW_MS = 15 * 60_000;
export const DUPLICATE_NOTICE_MAX = 2;

// Matches @better-auth/utils/dist/password.node.mjs scrypt parameters.
const BETTER_AUTH_SCRYPT = {
  N: 16384,
  r: 16,
  p: 1,
  dkLen: 64,
  maxmem: 128 * 16384 * 16 * 2,
};

export interface DuplicateSignUpDeps {
  mailer: Mailer;
  background: (work: Promise<void>) => void;
}

export interface DuplicateSignUpInput {
  email: string;
  password: string;
  siteUrl: string;
}

export interface DuplicateSignUpNoticeInput {
  email: string;
  name: string;
  locale: unknown;
  siteUrl: string;
}

function toMailLocale(value: unknown): MailLocale {
  if (value === 'ja' || value === 'vi') return value;
  return 'en';
}

export function equalizePasswordTiming(password: string): Promise<void> {
  const salt = crypto.randomBytes(16).toString('hex');
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      password.normalize('NFKC'),
      salt,
      BETTER_AUTH_SCRYPT.dkLen,
      {
        N: BETTER_AUTH_SCRYPT.N,
        r: BETTER_AUTH_SCRYPT.r,
        p: BETTER_AUTH_SCRYPT.p,
        maxmem: BETTER_AUTH_SCRYPT.maxmem,
      },
      (err) => {
        if (err) reject(err);
        else resolve();
      },
    );
  });
}

export async function sendDuplicateSignUpNotice(
  db: Db,
  deps: DuplicateSignUpDeps,
  input: DuplicateSignUpNoticeInput,
): Promise<boolean> {
  const normalizedEmail = input.email.trim().toLowerCase();
  if (!normalizedEmail) return false;

  const digest = crypto.createHash('sha256').update(normalizedEmail).digest('hex');
  const count = await consumeQuota(
    db,
    `dup-signup-mail:${digest}`,
    DUPLICATE_NOTICE_WINDOW_MS,
  );
  if (count > DUPLICATE_NOTICE_MAX) return false;

  const ownerLocale = toMailLocale(input.locale);
  const baseUrl = input.siteUrl.replace(/\/+$/, '');
  const content = duplicateSignUpMail(ownerLocale, {
    name: input.name,
    signInUrl: `${baseUrl}${localizedPath(ownerLocale, '/sign-in')}`,
    resetUrl: `${baseUrl}${localizedPath(ownerLocale, '/forgot')}`,
  });

  const work = Promise.resolve()
    .then(() => deps.mailer.send({ to: input.email, ...content }))
    .catch((err: unknown) => {
      logEvent('error', 'auth.duplicate_signup_mail_failed', {
        errorName: err instanceof Error ? err.name : 'UnknownError',
      });
    });
  deps.background(work);
  return true;
}

export async function handleDuplicateSignUp(
  db: Db,
  deps: DuplicateSignUpDeps,
  input: DuplicateSignUpInput,
): Promise<void> {
  await equalizePasswordTiming(input.password);

  const normalizedEmail = input.email.trim().toLowerCase();
  if (!normalizedEmail) return;

  const [existing] = await db
    .select({ name: users.name, email: users.email, locale: users.locale })
    .from(users)
    .where(sql`lower(${users.email}) = ${normalizedEmail}`)
    .limit(1);
  if (!existing) return;

  await sendDuplicateSignUpNotice(db, deps, {
    email: existing.email,
    name: existing.name,
    locale: existing.locale,
    siteUrl: input.siteUrl,
  });
}
