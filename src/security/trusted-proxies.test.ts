import { describe, expect, it } from 'vitest';
import { isValidTrustedProxy, resolveClientIpFromXff } from './trusted-proxies';

describe('isValidTrustedProxy', () => {
  it('accepts valid IPv4, IPv6, CIDR, and IPv4-mapped IPv6 CIDR entries', () => {
    for (const entry of [
      '127.0.0.1',
      '10.0.0.0/8',
      '192.168.1.0/24',
      '::1',
      '2001:db8::/32',
      '::ffff:10.0.0.1',
      '::ffff:10.0.0.0/104',
      '::ffff:10.0.0.0/96',
      '::ffff:10.0.0.1/128',
    ]) {
      expect(isValidTrustedProxy(entry), entry).toBe(true);
    }
  });

  it('rejects malformed IPs and out-of-range CIDR prefixes', () => {
    for (const entry of [
      '',
      'not-an-ip',
      '10.0.0.999',
      '10.0.0.0/33',
      '2001:db8::/129',
      '::ffff:10.0.0.0/24',
      '::ffff:10.0.0.0/95',
      '::ffff:10.0.0.0/129',
      '10.0.0.1/abc',
      '10.0.0.1/-1',
      '10.0.0.1/1/2',
    ]) {
      expect(isValidTrustedProxy(entry), entry).toBe(false);
    }
  });
});

describe('resolveClientIpFromXff', () => {
  it('strips trusted proxies from right to left despite spoofed left hops', () => {
    expect(resolveClientIpFromXff('9.9.9.1, 203.0.113.7, 10.0.0.1', ['10.0.0.1'])).toBe(
      '203.0.113.7',
    );
    expect(resolveClientIpFromXff('9.9.9.2, 203.0.113.7, 10.0.0.1', ['10.0.0.1'])).toBe(
      '203.0.113.7',
    );
    expect(resolveClientIpFromXff('198.51.100.42, 10.20.30.40', ['10.0.0.0/8'])).toBe(
      '198.51.100.42',
    );
    expect(resolveClientIpFromXff('203.0.113.7, 10.0.0.5', ['::ffff:10.0.0.0/104'])).toBe(
      '203.0.113.7',
    );
  });

  it('returns null when header is empty, invalid, or every hop is trusted', () => {
    expect(resolveClientIpFromXff(null, ['10.0.0.1'])).toBeNull();
    expect(resolveClientIpFromXff('', ['10.0.0.1'])).toBeNull();
    expect(resolveClientIpFromXff('10.0.0.1', ['10.0.0.1'])).toBeNull();
    expect(resolveClientIpFromXff('203.0.113.7, not-an-ip, 10.0.0.1', ['10.0.0.1'])).toBeNull();
    expect(resolveClientIpFromXff('203.0.113.7', [])).toBeNull();
  });
});
