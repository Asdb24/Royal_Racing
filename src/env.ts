import { z } from 'zod';
import { isValidTrustedProxy } from '@/security/trusted-proxies';

const postgresProtocols = new Set(['postgres:', 'postgresql:']);
const httpProtocols = new Set(['http:', 'https:']);
const smtpProtocols = new Set(['smtp:', 'smtps:']);
const PLACEHOLDER_AUTH_SECRETS = new Set([
  'dev-only-change-me-at-least-32-chars!!',
  'replace-with-random-secret-at-least-32-chars',
]);

function isPlaceholderAuthSecret(value: string): boolean {
  const lower = value.trim().toLowerCase();
  return (
    PLACEHOLDER_AUTH_SECRETS.has(lower) ||
    /^(?:dev-only-change-me|replace-with-random-secret)/.test(lower) ||
    lower.includes('change-me')
  );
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

const envSchema = databaseEnvSchema.extend({
  SITE_URL: z
    .string({ error: 'SITE_URL is required' })
    .trim()
    .min(1, 'SITE_URL is required')
    .refine(isSiteUrl, 'SITE_URL must be a valid http:// or https:// URL without credentials, query, or hash')
    .transform((value) => value.replace(/\/+$/, '')),
  AUTH_SECRET: z
    .string({ error: 'AUTH_SECRET is required' })
    .min(32, 'AUTH_SECRET must be at least 32 characters')
    .refine(
      (value) => value.replace(/\s/g, '').length >= 32,
      'AUTH_SECRET must be at least 32 non-whitespace characters',
    )
    .refine((value) => !isPlaceholderAuthSecret(value), 'AUTH_SECRET must not use a placeholder value'),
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
    .trim()
    .min(3, 'MAIL_FROM is required')
    .refine((value) => value.includes('@'), 'MAIL_FROM must contain an email address'),
  TRUSTED_PROXIES: z
    .string()
    .default('')
    .transform((value, ctx) => {
      const entries = value
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);
      const invalid = entries.filter((entry) => !isValidTrustedProxy(entry));
      if (invalid.length > 0) {
        ctx.addIssue({
          code: 'custom',
          message: `TRUSTED_PROXIES contains invalid IP or CIDR entries: ${invalid.join(', ')}`,
        });
        return z.NEVER;
      }
      return entries;
    }),
});

export type DatabaseEnv = z.infer<typeof databaseEnvSchema>;
export type Env = z.infer<typeof envSchema>;

type EnvSource = Record<string, string | undefined>;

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
