import { z } from 'zod';

const postgresProtocols = new Set(['postgres:', 'postgresql:']);
const httpProtocols = new Set(['http:', 'https:']);

function isPostgresUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return postgresProtocols.has(parsed.protocol) && parsed.hostname.length > 0;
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
    .refine(isPostgresUrl, 'DATABASE_URL must be a valid postgres:// or postgresql:// URL'),
});

const MIN_REVALIDATE_SECRET_LENGTH = 32;

function normalizeOptionalSecret(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

const envSchema = databaseEnvSchema.extend({
  SITE_URL: z
    .string({ error: 'SITE_URL is required' })
    .trim()
    .min(1, 'SITE_URL is required')
    .refine(isSiteUrl, 'SITE_URL must be a valid http:// or https:// origin without path, credentials, query, or hash')
    .transform((value) => value.replace(/\/+$/, '')),
  REVALIDATE_SECRET: z.preprocess(
    normalizeOptionalSecret,
    z
      .string()
      .min(
        MIN_REVALIDATE_SECRET_LENGTH,
        `REVALIDATE_SECRET must be at least ${MIN_REVALIDATE_SECRET_LENGTH} characters`,
      )
      .optional(),
  ),
});

export type DatabaseEnv = z.infer<typeof databaseEnvSchema>;
export type Env = z.infer<typeof envSchema>;

type EnvSource = Record<string, string | undefined>;

export function readRevalidateSecret(source: EnvSource = process.env): string | undefined {
  const raw = source.REVALIDATE_SECRET;
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length >= MIN_REVALIDATE_SECRET_LENGTH ? trimmed : undefined;
}

function parseWith<T>(schema: z.ZodType<T>, source: EnvSource): T {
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
  const key = `${process.env.DATABASE_URL ?? ''}\0${process.env.SITE_URL ?? ''}\0${process.env.REVALIDATE_SECRET ?? ''}`;
  if (!cachedEnv || cachedKey !== key) {
    cachedEnv = parseEnv(process.env);
    cachedKey = key;
  }
  return cachedEnv;
}
