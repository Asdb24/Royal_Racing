import net from 'node:net';

const DIGITS_ONLY = /^\d+$/;

/** Shared rate-limit bucket key when TRUSTED_PROXIES is set but XFF cannot yield a client IP. */
export const UNRESOLVED_PROXY_KEY = 'unresolved-proxy';

function expandIpv6(input: string): string[] {
  const lastColon = input.lastIndexOf(':');
  const tail = input.slice(lastColon + 1);
  let normalized = input;
  if (net.isIP(tail) === 4) {
    const [a = 0, b = 0, c = 0, d = 0] = tail.split('.').map(Number);
    const high = ((a << 8) | b).toString(16);
    const low = ((c << 8) | d).toString(16);
    normalized = `${input.slice(0, lastColon + 1)}${high}:${low}`;
  }

  if (normalized.includes('::')) {
    const [leftRaw = '', rightRaw = ''] = normalized.split('::');
    const left = leftRaw ? leftRaw.split(':') : [];
    const right = rightRaw ? rightRaw.split(':') : [];
    const zeros = Array<string>(8 - left.length - right.length).fill('0000');
    return [...left, ...zeros, ...right].map((g) => g.padStart(4, '0'));
  }

  return normalized.split(':').map((g) => g.padStart(4, '0'));
}

function ipToBytes(rawIp: string): Uint8Array | null {
  const family = net.isIP(rawIp);
  if (family === 4) {
    return Uint8Array.from(rawIp.split('.').map(Number));
  }
  if (family !== 6) return null;

  const groups = expandIpv6(rawIp);
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    const val = Number.parseInt(groups[i] ?? '0', 16);
    bytes[i * 2] = (val >> 8) & 0xff;
    bytes[i * 2 + 1] = val & 0xff;
  }

  const isMappedIpv4 =
    bytes.slice(0, 10).every((b) => b === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
  return isMappedIpv4 ? bytes.slice(12, 16) : bytes;
}

interface ParsedCidr {
  bytes: Uint8Array;
  prefix: number;
}

function parseCidr(entry: string): ParsedCidr | null {
  const checked = validateTrustedProxy(entry);
  if (!checked.ok) return null;
  const slash = checked.normalized.lastIndexOf('/');
  const addr = slash === -1 ? checked.normalized : checked.normalized.slice(0, slash);
  const bytes = ipToBytes(addr);
  if (!bytes) return null;
  if (slash === -1) return { bytes, prefix: bytes.length * 8 };
  return { bytes, prefix: Number(checked.normalized.slice(slash + 1)) };
}

function matchesCidr(ipBytes: Uint8Array, netCidr: ParsedCidr): boolean {
  if (ipBytes.length !== netCidr.bytes.length) return false;
  let bits = netCidr.prefix;
  for (let i = 0; i < ipBytes.length && bits > 0; i++) {
    const take = bits >= 8 ? 8 : bits;
    const mask = take === 8 ? 0xff : (0xff << (8 - take)) & 0xff;
    if (((ipBytes[i] ?? 0) & mask) !== ((netCidr.bytes[i] ?? 0) & mask)) {
      return false;
    }
    bits -= 8;
  }
  return true;
}

export type TrustedProxyValidation =
  | { ok: true; normalized: string }
  | { ok: false; reason: string };

/**
 * Validates one TRUSTED_PROXIES IP/CIDR entry and normalizes IPv4-mapped IPv6
 * entries (`::ffff:a.b.c.d/n` with `n >= 96`) to canonical IPv4 form so both
 * app logic and Better Auth interpret them identically.
 */
export function validateTrustedProxy(entry: string): TrustedProxyValidation {
  const trimmed = entry.trim();
  const slash = trimmed.lastIndexOf('/');
  const addr = slash === -1 ? trimmed : trimmed.slice(0, slash);
  const family = net.isIP(addr);
  const bytes = ipToBytes(addr);
  if (!bytes || (family !== 4 && family !== 6)) {
    return { ok: false, reason: `Invalid IP or CIDR "${trimmed}"` };
  }
  const isMappedIpv4 = family === 6 && bytes.length === 4;
  const maxBits = family === 6 ? 128 : 32;
  if (slash === -1) {
    return { ok: true, normalized: formatCanonicalIp(bytes) };
  }
  const prefixPart = trimmed.slice(slash + 1);
  if (!DIGITS_ONLY.test(prefixPart)) {
    return { ok: false, reason: `Invalid CIDR prefix in "${trimmed}"` };
  }
  const prefix = Number(prefixPart);
  if (prefix > maxBits) {
    return { ok: false, reason: `CIDR prefix out of range in "${trimmed}"` };
  }
  if (isMappedIpv4) {
    if (prefix < 96) {
      return {
        ok: false,
        reason: `IPv4-mapped IPv6 CIDR "${trimmed}" must use a prefix of at least /96 (got /${prefix})`,
      };
    }
    return { ok: true, normalized: `${formatCanonicalIp(bytes)}/${prefix - 96}` };
  }
  return { ok: true, normalized: `${formatCanonicalIp(bytes)}/${prefix}` };
}

export function normalizeTrustedProxies(entries: readonly string[]): string[] {
  const normalized: string[] = [];
  const reasons: string[] = [];
  for (const entry of entries) {
    const result = validateTrustedProxy(entry);
    if (result.ok) normalized.push(result.normalized);
    else reasons.push(result.reason);
  }
  if (reasons.length > 0) {
    throw new Error(`Invalid TRUSTED_PROXIES entries: ${reasons.join('; ')}`);
  }
  return normalized;
}

export function isValidTrustedProxy(entry: string): boolean {
  return validateTrustedProxy(entry).ok;
}

function formatCanonicalIp(bytes: Uint8Array): string {
  if (bytes.length === 4) {
    return `${bytes[0]}.${bytes[1]}.${bytes[2]}.${bytes[3]}`;
  }
  const groups: string[] = [];
  for (let i = 0; i < 8; i++) {
    const val = ((bytes[i * 2] ?? 0) << 8) | (bytes[i * 2 + 1] ?? 0);
    groups.push(val.toString(16));
  }
  let bestStart = -1;
  let bestLen = 0;
  let runStart = -1;
  let runLen = 0;
  for (let i = 0; i < 8; i++) {
    if (groups[i] === '0') {
      if (runStart === -1) runStart = i;
      runLen++;
      if (runLen > bestLen) {
        bestStart = runStart;
        bestLen = runLen;
      }
    } else {
      runStart = -1;
      runLen = 0;
    }
  }
  if (bestLen < 2) return groups.join(':');
  const left = groups.slice(0, bestStart).join(':');
  const right = groups.slice(bestStart + bestLen).join(':');
  return `${left}::${right}`;
}

/** Returns the full canonical IP (IPv4-mapped IPv6 unwrapped to IPv4, full IPv6 host kept) or null. */
export function canonicalizeIp(rawIp: string | null | undefined): string | null {
  const trimmed = (rawIp ?? '').trim();
  if (!trimmed) return null;
  const bytes = ipToBytes(trimmed);
  return bytes ? formatCanonicalIp(bytes) : null;
}

/**
 * Shared rate-limit IP key: IPv4 (including IPv4-mapped IPv6) stays exact,
 * IPv6 collapses to its `/64` prefix, and unresolvable input maps to
 * `UNRESOLVED_PROXY_KEY` when trusted proxies are configured.
 */
export function toRateLimitIpKey(
  rawIp: string | null | undefined,
  opts: { trustedProxiesConfigured?: boolean } = {},
): string | null {
  const trimmed = (rawIp ?? '').trim();
  const bytes = trimmed ? ipToBytes(trimmed) : null;
  if (!bytes) return opts.trustedProxiesConfigured ? UNRESOLVED_PROXY_KEY : null;
  if (bytes.length === 4) return formatCanonicalIp(bytes);
  const masked = new Uint8Array(16);
  masked.set(bytes.subarray(0, 8), 0);
  return `${formatCanonicalIp(masked)}/64`;
}

export function resolveRateLimitIpKeyFromXff(
  xffHeader: string | null,
  trustedProxies: readonly string[],
): string | null {
  if (trustedProxies.length === 0) return null;
  const clientIp = resolveClientIpFromXff(xffHeader, trustedProxies);
  return toRateLimitIpKey(clientIp, { trustedProxiesConfigured: true });
}

export function resolveClientIpFromXff(
  xffHeader: string | null,
  trustedProxies: readonly string[],
): string | null {
  if (!xffHeader || trustedProxies.length === 0) return null;
  const hops = xffHeader
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (hops.length === 0) return null;

  const nets = trustedProxies.map(parseCidr).filter((netCidr): netCidr is ParsedCidr => netCidr !== null);
  if (nets.length === 0) return null;

  for (let i = hops.length - 1; i >= 0; i--) {
    const hop = hops[i]!;
    const bytes = ipToBytes(hop);
    if (!bytes) return null;
    if (nets.some((netCidr) => matchesCidr(bytes, netCidr))) continue;
    return formatCanonicalIp(bytes);
  }
  return null;
}
