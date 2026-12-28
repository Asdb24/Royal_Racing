import { z } from 'zod';

const postgresProtocols = new Set(['postgres:', 'postgresql:']);

function isPostgresUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return postgresProtocols.has(parsed.protocol) && parsed.hostname.length > 0;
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

let cachedEnv: Env | undefined;

export function env(): Env {
  cachedEnv ??= parseEnv(process.env);
  return cachedEnv;
}
