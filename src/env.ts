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

const envSchema = z.object({
  DATABASE_URL: z
    .string({ error: 'DATABASE_URL is required' })
    .trim()
    .min(1, 'DATABASE_URL is required')
    .refine(isPostgresUrl, 'DATABASE_URL must be a valid postgres:// or postgresql:// URL'),
  SITE_URL: z
    .string({ error: 'SITE_URL is required' })
    .trim()
    .min(1, 'SITE_URL is required')
    .refine(isSiteUrl, 'SITE_URL must be a valid http:// or https:// origin without path, credentials, query, or hash')
    .transform((value) => value.replace(/\/+$/, '')),
});

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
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

let cachedKey: string | undefined;
let cachedEnv: Env | undefined;

export function env(): Env {
  const key = `${process.env.DATABASE_URL ?? ''}\0${process.env.SITE_URL ?? ''}`;
  if (!cachedEnv || cachedKey !== key) {
    cachedEnv = parseEnv(process.env);
    cachedKey = key;
  }
  return cachedEnv;
}
