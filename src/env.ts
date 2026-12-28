import { z } from 'zod';

const postgresProtocols = new Set(['postgres:', 'postgresql:']);
const httpProtocols = new Set(['http:', 'https:']);
const smtpProtocols = new Set(['smtp:', 'smtps:']);

function hasProtocol(value: string, allowed: ReadonlySet<string>): boolean {
  try {
    const parsed = new URL(value);
    return allowed.has(parsed.protocol) && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

const databaseUrlField = z
  .string({ error: 'DATABASE_URL is required' })
  .min(1, 'DATABASE_URL is required')
  .refine(
    (v) => hasProtocol(v, postgresProtocols),
    'DATABASE_URL must be a valid postgres:// or postgresql:// URL',
  );

const databaseEnvSchema = z.object({
  DATABASE_URL: databaseUrlField,
});

const envSchema = z.object({
  DATABASE_URL: databaseUrlField,
  AUTH_SECRET: z
    .string({ error: 'AUTH_SECRET is required' })
    .min(32, 'AUTH_SECRET must be at least 32 characters'),
  APP_URL: z
    .string({ error: 'APP_URL is required' })
    .min(1, 'APP_URL is required')
    .refine(
      (v) => hasProtocol(v, httpProtocols),
      'APP_URL must be a valid http:// or https:// URL',
    ),
  SMTP_URL: z
    .string({ error: 'SMTP_URL is required' })
    .min(1, 'SMTP_URL is required')
    .refine(
      (v) => hasProtocol(v, smtpProtocols),
      'SMTP_URL must be a valid smtp:// or smtps:// URL',
    ),
  MAIL_FROM: z
    .string({ error: 'MAIL_FROM is required' })
    .min(3, 'MAIL_FROM is required')
    .refine((v) => v.includes('@'), 'MAIL_FROM must contain an email address'),
  TRUSTED_PROXIES: z
    .string()
    .optional()
    .transform((value) =>
      value
        ? value
            .split(',')
            .map((entry) => entry.trim())
            .filter((entry) => entry.length > 0)
        : [],
    ),
});

export type DatabaseEnv = z.infer<typeof databaseEnvSchema>;
export type Env = z.infer<typeof envSchema>;

function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const key = issue.path.join('.');
      return key && !issue.message.includes(key) ? `${key}: ${issue.message}` : issue.message;
    })
    .join('; ');
}

export function parseDatabaseEnv(source: Record<string, string | undefined>): DatabaseEnv {
  const result = databaseEnvSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment configuration: ${formatIssues(result.error)}`);
  }
  return result.data;
}

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment configuration: ${formatIssues(result.error)}`);
  }
  return result.data;
}

let cachedDatabaseEnv: DatabaseEnv | undefined;
let cachedEnv: Env | undefined;

export function databaseEnv(): DatabaseEnv {
  cachedDatabaseEnv ??= parseDatabaseEnv(process.env);
  return cachedDatabaseEnv;
}

export function env(): Env {
  cachedEnv ??= parseEnv(process.env);
  return cachedEnv;
}
