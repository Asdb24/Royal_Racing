import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { rateLimits, sessions, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { signInDemoRole } from '@/modules/demo';
import { resolveClientIpFromXff } from '@/security/trusted-proxies';
import { createAuth } from './auth';
import { hashEmailKey } from './rate-limit';

const TEST_SECRET = 'hunt-demo-v6-secret-0123456789abcdef';
const SITE_URL = 'http://localhost:3000';
const PASSWORD = 'strong-password-123';

describe('demo sign-in IPv6 /64 rate limiting and session cap', () => {
  it('rate-limits and caps demo sessions within one IPv6 /64 while keeping full session IP', async () => {
    const db = await createTestDb();
    let created = 0;
    const errors: string[] = [];

    for (let i = 1; i <= 25; i++) {
      const clientIp = resolveClientIpFromXff(
        `2001:db8:abcd:1234::${i.toString(16)}, 10.0.0.1`,
        ['10.0.0.1'],
      );
      const res = await signInDemoRole(db, {
        demoMode: true,
        role: 'customer',
        locale: 'en',
        authSecret: TEST_SECRET,
        siteUrl: SITE_URL,
        clientIp,
        trustedProxiesConfigured: true,
        userAgent: 'hunt-test',
      });
      if (res.ok) created++;
      else errors.push(res.error);
    }

    const activeSessions = await db.select({ id: sessions.id, ipAddress: sessions.ipAddress }).from(sessions);
    // Security expectation: single /64 must be rate-limited at 10 req/10min (and capped at 20 sessions).
    expect(created, `created=${created} active=${activeSessions.length} errors=${JSON.stringify(errors)}`).toBeLessThanOrEqual(10);
    expect(activeSessions.some((s) => s.ipAddress === '2001:db8:abcd:1234::1')).toBe(true);
  }, 30_000);
});

describe('TRUSTED_PROXIES IPv4-mapped IPv6 CIDR normalization with Better Auth', () => {
  it('enforces Better Auth rate limit when TRUSTED_PROXIES uses ::ffff:10.0.0.0/104', async () => {
    const db = await createTestDb();
    const pending: Promise<void>[] = [];
    const auth = createAuth({
      db,
      secret: TEST_SECRET,
      siteUrl: SITE_URL,
      trustedProxies: ['::ffff:10.0.0.0/104'],
      mailer: { async send() {} },
      background: (work) => {
        pending.push(work);
      },
    });
    const post = (path: string, body: Record<string, unknown>, headers?: HeadersInit) =>
      auth.handler(
        new Request(`${SITE_URL}/api/auth${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(headers as Record<string, string>) },
          body: JSON.stringify(body),
        }),
      );

    // Pre-create 7 users so /sign-in/email exercises the per-IP Better Auth rule (5/60s).
    for (let i = 1; i <= 7; i++) {
      const email = `mapped${i}@example.com`;
      await post('/sign-up/email', { name: `M${i}`, email, password: PASSWORD });
      await Promise.all(pending.splice(0));
      await db.update(users).set({ emailVerified: true }).where(eq(users.email, email));
    }

    // Confirm Royal Racing accepts this proxy and resolves client IP to 198.51.100.7
    expect(resolveClientIpFromXff('198.51.100.7, ::ffff:10.0.0.5', ['::ffff:10.0.0.0/104'])).toBe(
      '198.51.100.7',
    );

    const statuses: number[] = [];
    for (let i = 1; i <= 7; i++) {
      const res = await post(
        '/sign-in/email',
        { email: `mapped${i}@example.com`, password: PASSWORD },
        { 'x-forwarded-for': '198.51.100.7, ::ffff:10.0.0.5' },
      );
      statuses.push(res.status);
    }

    const baKeys = (await db.select({ key: rateLimits.key }).from(rateLimits)).filter((r) =>
      r.key.includes('|/sign-in/email'),
    );
    // Expected: Better Auth stores 198.51.100.7|/sign-in/email and blocks attempts 6 & 7 with 429.
    expect(baKeys.map((r) => r.key)).toContain('198.51.100.7|/sign-in/email');
    expect(statuses).toContain(429);
  }, 30_000);

  it('collapses IPv6 /128 addresses in the same /64 inside hashEmailKey', () => {
    const keys = new Set<string | null>();
    for (let i = 1; i <= 10; i++) {
      keys.add(hashEmailKey('/sign-in/email', 'victim@example.com', `2001:db8:abcd:1234::${i.toString(16)}`));
    }
    expect(keys.size).toBe(1);
  });
});
