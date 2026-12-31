import { isHiddenField, isSecretParam } from './log-secret-names';
import {
  decodeFully,
  MAX_SCANNED_LEN,
  REDACTED,
  scrubSensitiveUrlPath,
  scrubString,
} from './log-scrub';

const MAX_DEPTH = 6;
const MAX_URL_DEPTH = 3;
const ABSOLUTE_URL_RE = /^[a-z][a-z0-9+.-]*:\/\//i;

function sanitizeParam(name: string, raw: string, depth: number): string {
  const value = decodeFully(raw);
  if (value === null || isSecretParam(name)) return REDACTED;
  if (value.includes('?') || value.includes('#') || value.startsWith('/') || ABSOLUTE_URL_RE.test(value)) {
    return depth < MAX_URL_DEPTH ? sanitizeUrlForLog(value, depth + 1) : REDACTED;
  }
  return scrubString(value);
}

export function sanitizeUrlForLog(rawUrl: string, depth = 0): string {
  const isAbsolute = ABSOLUTE_URL_RE.test(rawUrl);
  // Only web addresses have the shape read below. Others, and very long ones, go through the text search.
  if (rawUrl.length > MAX_SCANNED_LEN || (isAbsolute && !/^https?:/i.test(rawUrl))) return scrubString(rawUrl);
  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    const kept = new URLSearchParams();
    for (const [name, raw] of parsed.searchParams.entries()) {
      kept.set(name, sanitizeParam(name, raw, depth));
    }
    const query = kept.toString();
    const origin = isAbsolute ? `${parsed.protocol}//${parsed.host}` : '';
    const decodedPath = decodeFully(parsed.pathname);
    const safePath =
      decodedPath === null
        ? `/${REDACTED}`
        : scrubSensitiveUrlPath(
            decodedPath !== parsed.pathname &&
              /\/(?:tickets\/transfer|invoices\/verify|auth\/reset-password)\//i.test(decodedPath)
              ? decodedPath
              : parsed.pathname,
            { wholePathRemainder: true },
          );
    return `${origin}${safePath}${query ? `?${query}` : ''}`;
  } catch {
    return scrubString(rawUrl);
  }
}

export function sanitizeValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') return scrubString(value);
  if (value instanceof Date) return value.toISOString();
  if (depth >= MAX_DEPTH) return '[truncated]';
  if (value instanceof Error) {
    return {
      name: scrubString(value.name),
      message: scrubString(value.message),
    };
  }
  if (typeof value !== 'object') return scrubString(String(value));
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1, seen));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const safeKey = scrubString(k);
    out[safeKey] = isHiddenField(k) ? REDACTED : sanitizeValue(v, depth + 1, seen);
  }
  return out;
}
