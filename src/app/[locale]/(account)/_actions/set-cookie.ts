export interface ParsedCookieOptions {
  maxAge?: number;
  expires?: Date;
  domain?: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: 'lax' | 'strict' | 'none';
  partitioned?: boolean;
}

export interface ParsedSetCookie {
  name: string;
  value: string;
  options: ParsedCookieOptions;
}

function unquoteValue(raw: string): string {
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1);
  }
  return raw;
}

function safeDecode(raw: string): string {
  if (!raw.includes('%')) return raw;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function applyAttribute(options: ParsedCookieOptions, part: string): void {
  const eqIdx = part.indexOf('=');
  const key = (eqIdx === -1 ? part : part.slice(0, eqIdx)).trim().toLowerCase();
  const value = eqIdx === -1 ? '' : part.slice(eqIdx + 1).trim();

  if (key === 'max-age') {
    const parsed = Number.parseInt(value, 10);
    if (Number.isFinite(parsed)) options.maxAge = parsed;
    return;
  }
  if (key === 'expires') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) options.expires = parsed;
    return;
  }
  if (key === 'domain' && value) {
    options.domain = value;
    return;
  }
  if (key === 'path' && value) {
    options.path = value;
    return;
  }
  if (key === 'secure') {
    options.secure = true;
    return;
  }
  if (key === 'httponly') {
    options.httpOnly = true;
    return;
  }
  if (key === 'partitioned') {
    options.partitioned = true;
    return;
  }
  if (key === 'samesite') {
    const mode = value.toLowerCase();
    if (mode === 'lax' || mode === 'strict' || mode === 'none') {
      options.sameSite = mode;
    }
  }
}

export function parseSetCookieHeaders(rawHeaders: readonly string[]): ParsedSetCookie[] {
  const out: ParsedSetCookie[] = [];
  for (const header of rawHeaders) {
    const segments = header.split(';').map((seg) => seg.trim());
    const pair = segments[0];
    if (!pair) continue;
    const eqIdx = pair.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = pair.slice(0, eqIdx).trim();
    const rawValue = unquoteValue(pair.slice(eqIdx + 1));
    if (!name) continue;
    const options: ParsedCookieOptions = {};
    for (let i = 1; i < segments.length; i += 1) {
      const seg = segments[i];
      if (seg) applyAttribute(options, seg);
    }
    out.push({ name, value: safeDecode(rawValue), options });
  }
  return out;
}
