import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { rateLimits, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { createAuth, consumeIpQuota } from '@/modules/identity';
import { isValidTrustedProxy, resolveClientIpFromXff } from './trusted-proxies';

const TEST_SECRET = 'hunt-proxy-secret-0123456789abcdef01';
const SITE_URL = 'http://localhost:3000';
const PASSWORD = 'strong-password-123';

async function createAuthHarness(trustedProxies: string[]) {
  const db = await createTestDb();
  const pending: Promise<void>[] = [];
  const auth = createAuth({
    db,
    secret: TEST_SECRET,
    siteUrl: SITE_URL,
    trustedProxies,
    mailer: { async send() {} },
    background: (work) => {
      pending.push(work);
    },
  });
  const post = (path: string, body: Record<string, unknown>, headers?: HeadersInit) => {
    const merged = new Headers(headers);
    if (!merged.has('content-type')) merged.set('content-type', 'application/json');
    return auth.handler(
      new Request(`${SITE_URL}/api/auth${path}`, {
        method: 'POST',
        headers: merged,
        body: JSON.stringify(body),
      }),
    );
  };
  return { db, auth, pending, post };
}

describe('IPv6 /64 prefix grouping in rate limits', () => {
  it('shares one email-rl bucket and returns 429 for rotating /128 inside one IPv6 /64 on /sign-in/email', async () => {
    const h = await createAuthHarness(['10.0.0.1']);
    const email = 'victim-v6@example.com';
    const signUp = await h.post('/sign-up/email', { name: 'V', email, password: PASSWORD });
    expect(signUp.status).toBe(200);
    await Promise.all(h.pending);
    await h.db.update(users).set({ emailVerified: true }).where(eq(users.email, email));

    // Attacker holds a single /64 allocation (2001:db8:abcd:1234::/64) and rotates the host ID.
    const statuses: number[] = [];
    for (let i = 1; i <= 12; i++) {
      const ip = `2001:db8:abcd:1234::${i.toString(16)}`;
      const res = await h.post(
        '/sign-in/email',
        { email, password: `wrong-password-${i}` },
        { 'x-forwarded-for': `${ip}, 10.0.0.1` },
      );
      statuses.push(res.status);
    }

    const keys = await h.db.select({ key: rateLimits.key }).from(rateLimits);
    const emailRlKeys = keys.filter((k) => k.key.startsWith('email-rl:/sign-in/email:'));
    expect(emailRlKeys).toHaveLength(1);
    expect(statuses).toContain(429);
  }, 30_000);

  it('shares one consumeIpQuota bucket for the same IPv6 /64', async () => {
    const db = await createTestDb();
    const counts: Array<number | null> = [];
    for (let i = 1; i <= 10; i++) {
      const xff = `2001:db8:abcd:1234::${i.toString(16)}, 10.0.0.1`;
      counts.push(await consumeIpQuota(db, 'alerts-unsub', xff, ['10.0.0.1'], 60_000));
    }
    expect(counts[counts.length - 1]).toBe(10);
  });

  it('rate-limits /sign-up/email for rotating /128 inside the same IPv6 /64', async () => {
    const h = await createAuthHarness(['10.0.0.1']);
    const statuses: number[] = [];
    for (let i = 1; i <= 15; i++) {
      const ip = `2001:db8:abcd:1234::${i.toString(16)}`;
      const res = await h.post(
        '/sign-up/email',
        { name: `Bot ${i}`, email: `bot-${i}@example.com`, password: PASSWORD },
        { 'x-forwarded-for': `${ip}, 10.0.0.1` },
      );
      statuses.push(res.status);
    }
    expect(statuses).toContain(429);
  }, 30_000);
});

describe('spoofed X-Forwarded-For and consumeIpQuota unresolved-proxy bucket', () => {
  it('routes unresolvable XFF hops into the shared unresolved-proxy bucket when trusted proxies are set', async () => {
    const db = await createTestDb();
    const results: Array<number | null> = [];
    for (let i = 1; i <= 35; i++) {
      const count = await consumeIpQuota(
        db,
        'alerts-unsub',
        `not-an-ip-${i}, 10.0.0.1`,
        ['10.0.0.1'],
        60_000,
      );
      results.push(count);
    }
    // Security expectation: malformed client hop must NOT bypass quota by returning null.
    expect(results.every((c) => c === null)).toBe(false);
    expect(results[results.length - 1]).toBeGreaterThan(30);
  });

  it('normalizes duplicate X-Forwarded-For headers, leading zeros, and IPv4-mapped IPv6', () => {
    const headers = new Headers();
    headers.append('x-forwarded-for', '198.51.100.1');
    headers.append('x-forwarded-for', '10.0.0.1');
    expect(resolveClientIpFromXff(headers.get('x-forwarded-for'), ['10.0.0.1'])).toBe('198.51.100.1');
    expect(resolveClientIpFromXff('198.51.100.9, 198.51.100.1, 10.0.0.1', ['10.0.0.1'])).toBe('198.51.100.1');
    expect(resolveClientIpFromXff('::ffff:198.51.100.1, 10.0.0.1', ['10.0.0.1'])).toBe('198.51.100.1');
    expect(resolveClientIpFromXff('2001:0db8:0000:0000:0000:0000:0000:0001, 10.0.0.1', ['10.0.0.1'])).toBe('2001:db8::1');
  });

  it('checks CIDR validation and trailing/empty hop edge cases', () => {
    expect(isValidTrustedProxy('10.0.0.0/33')).toBe(false);
    expect(isValidTrustedProxy('10.0.0.0/-1')).toBe(false);
    expect(isValidTrustedProxy('2001:db8::/129')).toBe(false);
    expect(isValidTrustedProxy('::ffff:10.0.0.0/95')).toBe(false);
    expect(resolveClientIpFromXff('  198.51.100.5 , , 10.0.0.1 , ', ['10.0.0.1'])).toBe('198.51.100.5');
    expect(resolveClientIpFromXff('garbage, 10.0.0.1', ['10.0.0.1'])).toBeNull();
    expect(resolveClientIpFromXff('garbage, 198.51.100.5, 10.0.0.1', ['10.0.0.1'])).toBe('198.51.100.5');
  });
});

describe('auth trailing slash and verify-password limits', () => {
  it('enforces /sign-in/email 5/min limit even with trailing slash or /verify-password', async () => {
    const h = await createAuthHarness(['10.0.0.1']);
    const xff = { 'x-forwarded-for': '203.0.113.77, 10.0.0.1' };
    const slashStatuses: number[] = [];
    for (let i = 1; i <= 8; i++) {
      const res = await h.post(
        '/sign-in/email/',
        { email: `s${i}@example.com`, password: 'wrong-password-123' },
        xff,
      );
      slashStatuses.push(res.status);
    }
    // Check if trailing slash either returns 404 or is rate limited at 5.
    const non404 = slashStatuses.filter((s) => s !== 404);
    if (non404.length > 0) {
      expect(non404).toContain(429);
    } else {
      expect(slashStatuses.every((s) => s === 404)).toBe(true);
    }
  });

  it('enforces /verify-password 5/min limit with TRUSTED_PROXIES (not 100/min fallback)', async () => {
    const h = await createAuthHarness(['10.0.0.1']);
    const email = 'vp@example.com';
    await h.post('/sign-up/email', { name: 'VP', email, password: PASSWORD });
    await Promise.all(h.pending);
    await h.db.update(users).set({ emailVerified: true }).where(eq(users.email, email));
    const signIn = await h.post('/sign-in/email', { email, password: PASSWORD });
    const rawCookies = signIn.headers.getSetCookie?.() ?? [];
    const cookie = rawCookies.map((c) => c.split(';')[0]).join('; ');
    const headers = { cookie, 'x-forwarded-for': '203.0.113.88, 10.0.0.1' };
    const statuses: number[] = [];
    for (let i = 1; i <= 7; i++) {
      const res = await h.post('/verify-password', { password: 'wrong-password-123' }, headers);
      statuses.push(res.status);
    }
    // If /verify-password exists, it must enforce 5/min.
    const non404 = statuses.filter((s) => s !== 404);
    if (non404.length > 0) {
      expect(non404).toContain(429);
    } else {
      expect(statuses.every((s) => s === 404)).toBe(true);
    }
  });
});
