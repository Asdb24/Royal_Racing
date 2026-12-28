const INTERNAL_ORIGIN = 'https://royal.internal';
const MAX_NEXT_LENGTH = 2048;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;
const ENCODED_SLASH_RE = /%(?:2f|5c)/i;
const ENCODED_CRLF_RE = /%0[ad]/i;

function splitRawPath(value: string): string {
  const queryIdx = value.indexOf('?');
  const hashIdx = value.indexOf('#');
  let end = value.length;
  if (queryIdx !== -1 && queryIdx < end) end = queryIdx;
  if (hashIdx !== -1 && hashIdx < end) end = hashIdx;
  return value.slice(0, end);
}

function isUnsafeRawPath(rawPath: string): boolean {
  if (!rawPath.startsWith('/')) return true;
  if (rawPath.includes('//') || rawPath.includes('\\')) return true;
  if (ENCODED_SLASH_RE.test(rawPath)) return true;
  return false;
}

function isUnsafeDecodedPath(pathname: string): boolean {
  if (!pathname.startsWith('/') || pathname.includes('//') || pathname.includes('\\')) {
    return true;
  }
  let current = pathname;
  for (let pass = 0; pass < 3; pass += 1) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return true;
    }
    if (!decoded.startsWith('/') || decoded.includes('//') || decoded.includes('\\')) {
      return true;
    }
    if (CONTROL_CHAR_RE.test(decoded)) {
      return true;
    }
    if (decoded === current) break;
    current = decoded;
  }
  return false;
}

export function safeNext(value: unknown): string {
  if (typeof value !== 'string') return '/';
  if (value.length === 0 || value.length > MAX_NEXT_LENGTH) return '/';
  if (CONTROL_CHAR_RE.test(value) || ENCODED_CRLF_RE.test(value)) return '/';

  const rawPath = splitRawPath(value);
  if (isUnsafeRawPath(rawPath)) return '/';

  let parsed: URL;
  try {
    parsed = new URL(value, INTERNAL_ORIGIN);
  } catch {
    return '/';
  }

  if (parsed.origin !== INTERNAL_ORIGIN) return '/';
  if (parsed.username !== '' || parsed.password !== '') return '/';
  if (isUnsafeDecodedPath(parsed.pathname)) return '/';

  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}
