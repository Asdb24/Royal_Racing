import { z } from 'zod';
import { normalizeTrustedProxies } from '@/security/trusted-proxies';

const postgresProtocols = new Set(['postgres:', 'postgresql:']);
const httpProtocols = new Set(['http:', 'https:']);
const smtpProtocols = new Set(['smtp:', 'smtps:']);
const PLACEHOLDER_SECRETS = new Set([
  'dev-only-change-me-at-least-32-chars!!',
  'replace-with-random-secret-at-least-32-chars',
]);

const REQUIRED_SECRETS = [
  'AUTH_SECRET',
  'TICKET_SECRET',
  'PAYMENT_SIMULATOR_SECRET',
  'JOBS_SECRET',
] as const;

function isPlaceholderSecret(value: string): boolean {
  const lower = value.trim().toLowerCase();
  return (
    PLACEHOLDER_SECRETS.has(lower) ||
    /^(?:dev-only-change-me|replace-with-random-secret)/.test(lower) ||
    lower.includes('change-me')
  );
}

function secretSchema(name: string) {
  return z
    .string({ error: `${name} is required` })
    .trim()
    .min(32, `${name} must be at least 32 characters`)
    .refine(
      (value) => value.replace(/\s/g, '').length >= 32,
      `${name} must be at least 32 non-whitespace characters`,
    )
    .refine((value) => !isPlaceholderSecret(value), `${name} must not use a placeholder value`);
}

function optionalTrimmedString() {
  return z
    .string()
    .optional()
    .transform((value) => {
      const trimmed = value?.trim();
      return trimmed && trimmed.length > 0 ? trimmed : undefined;
    });
}

function hasProtocol(value: string, allowed: ReadonlySet<string>): boolean {
  try {
    const parsed = new URL(value);
    return allowed.has(parsed.protocol) && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

function isSiteUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      httpProtocols.has(parsed.protocol) &&
      parsed.hostname.length > 0 &&
      parsed.pathname.replace(/\/+$/, '') === '' &&
      parsed.username.length === 0 &&
      parsed.password.length === 0 &&
      parsed.search.length === 0 &&
      parsed.hash.length === 0
    );
  } catch {
    return false;
  }
}

const databaseEnvSchema = z.object({
  DATABASE_URL: z
    .string({ error: 'DATABASE_URL is required' })
    .trim()
    .min(1, 'DATABASE_URL is required')
    .refine(
      (value) => hasProtocol(value, postgresProtocols),
      'DATABASE_URL must be a valid postgres:// or postgresql:// URL',
    ),
});

function normalizeOptionalSecret(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseDemoModeFlag(value: string | undefined, ctx: z.RefinementCtx): boolean {
  const normalized = (value ?? '').trim().toLowerCase();
  if (normalized === '' || normalized === 'false' || normalized === '0') return false;
  if (normalized === 'true' || normalized === '1') return true;
  ctx.addIssue({ code: 'custom', message: 'DEMO_MODE must be true, false, 1, or 0' });
  return z.NEVER;
}

const envSchema = databaseEnvSchema
  .extend({
    DEMO_MODE: z.string().optional().transform(parseDemoModeFlag),
    SITE_URL: z
      .string({ error: 'SITE_URL is required' })
      .trim()
      .min(1, 'SITE_URL is required')
      .refine(isSiteUrl, 'SITE_URL must be a valid http:// or https:// origin without path, credentials, query, or hash')
      .transform((value) => value.replace(/\/+$/, '')),
    AUTH_SECRET: secretSchema('AUTH_SECRET'),
    TICKET_SECRET: secretSchema('TICKET_SECRET'),
    PAYMENT_SIMULATOR_SECRET: secretSchema('PAYMENT_SIMULATOR_SECRET'),
    JOBS_SECRET: secretSchema('JOBS_SECRET'),
    STRIPE_SECRET_KEY: optionalTrimmedString().refine(
      (value) => value === undefined || /^(?:sk|rk)_test_/.test(value),
      'STRIPE_SECRET_KEY must be a Stripe test key (sk_test_ or rk_test_)',
    ),
    STRIPE_WEBHOOK_SECRET: optionalTrimmedString().refine(
      (value) => value === undefined || value.startsWith('whsec_'),
      'STRIPE_WEBHOOK_SECRET must start with whsec_',
    ),
    REVALIDATE_SECRET: z.preprocess(
      normalizeOptionalSecret,
      secretSchema('REVALIDATE_SECRET').optional(),
    ),
    BALLOT_SEED_KEY: z.preprocess(
      normalizeOptionalSecret,
      secretSchema('BALLOT_SEED_KEY').optional(),
    ),
    SMTP_URL: z
      .string({ error: 'SMTP_URL is required' })
      .trim()
      .min(1, 'SMTP_URL is required')
      .refine(
        (value) => hasProtocol(value, smtpProtocols),
        'SMTP_URL must be a valid smtp:// or smtps:// URL',
      ),
    MAIL_FROM: z
      .string({ error: 'MAIL_FROM is required' })
      .refine(
        (value) => !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(value),
        'MAIL_FROM must not contain newline or control characters',
      )
      .trim()
      .min(3, 'MAIL_FROM is required')
      .refine((value) => value.includes('@'), 'MAIL_FROM must contain an email address'),
    TRUSTED_PROXIES: z
      .string()
      .default('')
      .transform((value, ctx) => {
        const entries = value.split(',').map((entry) => entry.trim()).filter(Boolean);
        try {
          return normalizeTrustedProxies(entries);
        } catch (err) {
          ctx.addIssue({
            code: 'custom',
            message: err instanceof Error ? err.message : 'Invalid TRUSTED_PROXIES entries',
          });
          return z.NEVER;
        }
      }),
  })
  .superRefine((data, ctx) => {
    const seen = new Map<string, string>();
    const secretKeys = [...REQUIRED_SECRETS, 'REVALIDATE_SECRET', 'BALLOT_SEED_KEY'] as const;
    for (const key of secretKeys) {
      const value = data[key];
      if (!value) continue;
      const prior = seen.get(value);
      if (prior) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} must be distinct from ${prior}`,
        });
      } else {
        seen.set(value, key);
      }
    }
    if (data.STRIPE_SECRET_KEY && !data.STRIPE_WEBHOOK_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['STRIPE_WEBHOOK_SECRET'],
        message: 'STRIPE_WEBHOOK_SECRET is required when STRIPE_SECRET_KEY is set',
      });
    }
    if (data.STRIPE_WEBHOOK_SECRET && !data.STRIPE_SECRET_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['STRIPE_SECRET_KEY'],
        message: 'STRIPE_SECRET_KEY is required when STRIPE_WEBHOOK_SECRET is set',
      });
    }
  });

export type DatabaseEnv = z.infer<typeof databaseEnvSchema>;
export type Env = z.infer<typeof envSchema>;

type EnvSource = Record<string, string | undefined>;

export function readRevalidateSecret(source: EnvSource = process.env): string | undefined {
  const raw = source.REVALIDATE_SECRET;
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  const parsed = secretSchema('REVALIDATE_SECRET').safeParse(trimmed);
  if (!parsed.success) return undefined;
  for (const name of [...REQUIRED_SECRETS, 'BALLOT_SEED_KEY'] as const) {
    if (source[name]?.trim() === parsed.data) return undefined;
  }
  return parsed.data;
}

export function resolveBallotMasterSecrets(
  config: Pick<Env, 'BALLOT_SEED_KEY' | 'AUTH_SECRET'> = env(),
): string[] {
  return [config.BALLOT_SEED_KEY, config.AUTH_SECRET].filter(
    (value): value is string => typeof value === 'string' && value.length > 0,
  );
}

export function isDemoMode(source: EnvSource = process.env): boolean {
  const raw = source.DEMO_MODE;
  if (typeof raw !== 'string') return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === 'true' || normalized === '1';
}

function parseWith<Schema extends z.ZodType>(schema: Schema, source: EnvSource): z.output<Schema> {
  const result = schema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => {
        const key = issue.path.join('.');
        return key && !issue.message.includes(key) ? `${key}: ${issue.message}` : issue.message;
      })
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return result.data;
}

export function parseEnv(source: EnvSource): Env {
  return parseWith(envSchema, source);
}

export function parseDatabaseEnv(source: EnvSource): DatabaseEnv {
  return parseWith(databaseEnvSchema, source);
}

/** Migration and import commands need the database only, not the web settings. */
export function databaseEnv(): DatabaseEnv {
  return parseDatabaseEnv(process.env);
}

let cachedKey: string | undefined;
let cachedEnv: Env | undefined;

export function env(): Env {
  const key = JSON.stringify(Object.keys(envSchema.shape).map((name) => process.env[name]));
  if (!cachedEnv || cachedKey !== key) {
    cachedEnv = parseEnv(process.env);
    cachedKey = key;
  }
  return cachedEnv;
}
