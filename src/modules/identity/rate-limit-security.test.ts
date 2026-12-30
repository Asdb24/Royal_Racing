import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { rateLimits, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { resolveClientIpFromXff } from '@/security/trusted-proxies';
import { createAuth } from './auth';

const TEST_SECRET = 'rate-limit-sec-secret-0123456789abcd';
const SITE_URL = 'http://localhost:3000';
const PASSWORD = 'strong-password-123';

interface Harness {
  db: Db;
  auth: ReturnType<typeof createAuth>;
  pending: Promise<void>[];
  flush(): Promise<void>;
  post(path: string, body: Record<string, unknown>, headers?: HeadersInit): Promise<Response>;
  createVerifiedUser(email: string, name?: string): Promise<string>;
}

async function createHarness(trustedProxies: string[] = []): Promise<Harness> {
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

  const flush = async () => {
    while (pending.length > 0) {
      await Promise.all(pending.splice(0, pending.length));
    }
  };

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

  const createVerifiedUser = async (email: string, name = 'User') => {
    const res = await post('/sign-up/email', { name, email, password: PASSWORD });
    expect(res.status).toBe(200);
    await flush();
    await db.update(users).set({ emailVerified: true }).where(eq(users.email, email));
    const [row] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    return row!.id;
  };

  return { db, auth, pending, flush, post, createVerifiedUser };
}

function cookieHeader(res: Response): Headers {
  const raw = res.headers.getSetCookie?.() ?? [];
  return new Headers({ cookie: raw.map((entry) => entry.split(';')[0]).join('; ') });
}

describe('A-2 sign-up email rate limit', () => {
  it('enforces per-email quota on /sign-up/email and returns 429 after quota', async () => {
    const h = await createHarness([]);
    for (let i = 1; i <= 5; i++) {
      const res = await h.post('/sign-up/email', {
        name: `Try ${i}`,
        email: 'target@example.com',
        password: PASSWORD,
      });
      expect(res.status, `attempt ${i}`).toBe(200);
    }
    const sixth = await h.post('/sign-up/email', {
      name: 'Try 6',
      email: 'TARGET@example.com',
      password: PASSWORD,
    });
    expect(sixth.status).toBe(429);
  }, 20_000);
});

describe('A-2 fail-closed unresolved IP rate limit with TRUSTED_PROXIES', () => {
  it.each([
    ['missing XFF', undefined],
    ['malformed XFF', 'not-an-ip'],
    ['all-trusted XFF', '10.0.0.1'],
  ] as const)('does not fail open on %s and returns 429 after quota', async (_label, xff) => {
    const h = await createHarness(['10.0.0.1']);
    const hdrs: Record<string, string> = xff ? { 'x-forwarded-for': xff } : {};
    let saw429 = false;
    for (let i = 1; i <= 25; i++) {
      const res = await h.post(
        '/sign-in/email',
        { email: `u${i}@example.com`, password: 'wrong-password-123' },
        hdrs,
      );
      if (res.status === 429) {
        saw429 = true;
        break;
      }
    }
    expect(saw429).toBe(true);
  }, 20_000);
});

describe('A-2 tight limits on sensitive password and deletion routes', () => {
  it('limits /reset-password, /change-password, and /delete-user to 5/60s with TRUSTED_PROXIES', async () => {
    const h = await createHarness(['10.0.0.1']);
    const ipHeaders = { 'x-forwarded-for': '203.0.113.50, 10.0.0.1' };

    for (let i = 1; i <= 5; i++) {
      const res = await h.post(
        '/reset-password',
        { token: `bad-token-${i}`, newPassword: 'updated-password-123' },
        ipHeaders,
      );
      expect(res.status, `reset ${i}`).not.toBe(429);
    }
    expect(
      (
        await h.post(
          '/reset-password',
          { token: 'bad-token-6', newPassword: 'updated-password-123' },
          ipHeaders,
        )
      ).status,
    ).toBe(429);

    const cpHeaders = { 'x-forwarded-for': '203.0.113.51, 10.0.0.1' };
    await h.createVerifiedUser('cp-limit@example.com');
    const signIn = await h.post('/sign-in/email', { email: 'cp-limit@example.com', password: PASSWORD });
    const sessionCookie = cookieHeader(signIn);
    const mergedCp = new Headers(sessionCookie);
    mergedCp.set('x-forwarded-for', cpHeaders['x-forwarded-for']);
    for (let i = 1; i <= 5; i++) {
      const res = await h.post(
        '/change-password',
        { currentPassword: 'wrong-password-123', newPassword: 'updated-password-123' },
        mergedCp,
      );
      expect(res.status, `change-password ${i}`).not.toBe(429);
    }
    expect(
      (
        await h.post(
          '/change-password',
          { currentPassword: 'wrong-password-123', newPassword: 'updated-password-123' },
          mergedCp,
        )
      ).status,
    ).toBe(429);

    const delHeaders = new Headers(sessionCookie);
    delHeaders.set('x-forwarded-for', '203.0.113.52, 10.0.0.1');
    for (let i = 1; i <= 5; i++) {
      const res = await h.post('/delete-user', { password: 'wrong-password-123' }, delHeaders);
      expect(res.status, `delete-user ${i}`).not.toBe(429);
    }
    expect(
      (await h.post('/delete-user', { password: 'wrong-password-123' }, delHeaders)).status,
    ).toBe(429);
  }, 20_000);
});

describe('limits that do not depend on the address of the visitor', () => {
  it('stops password guessing with a signed-in session, for that account only', async () => {
    const h = await createHarness([]);
    const sessionOf = async (email: string) => {
      await h.createVerifiedUser(email);
      return cookieHeader(await h.post('/sign-in/email', { email, password: PASSWORD }));
    };
    const [target, other] = [await sessionOf('guess@example.com'), await sessionOf('other@example.com')];
    const guess = async (path: string, session: Headers) =>
      (await h.post(path, { currentPassword: 'wrong-password-123', newPassword: 'updated-password-123', password: 'wrong-password-123' }, session)).status;
    for (const path of ['/change-password', '/delete-user']) {
      for (let i = 1; i <= 5; i++) expect(await guess(path, target), `${path} ${i}`).not.toBe(429);
      expect(await guess(path, target), path).toBe(429);
      expect(await guess(path, other), path).not.toBe(429);
    }
  }, 30_000);

  it('never refuses to read the session when the address cannot be resolved', async () => {
    const h = await createHarness(['10.0.0.1']);
    for (let i = 1; i <= 101; i++) await h.auth.api.getSession({ headers: new Headers() });
    expect(await h.auth.api.getSession({ headers: new Headers() })).toBeNull();
  }, 20_000);
});

describe('F-1 unresolved IP flood isolation', () => {
  it('still allows signed-in /change-password and /delete-user up to their user quota after unauthenticated unresolved-IP flood', async () => {
    const h = await createHarness(['10.0.0.1']);
    await h.createVerifiedUser('signed-in@example.com');
    const session = cookieHeader(
      await h.post('/sign-in/email', { email: 'signed-in@example.com', password: PASSWORD }),
    );
    const body = { currentPassword: 'wrong-password-123', newPassword: 'updated-password-123', password: 'wrong-password-123' };

    for (const path of ['/change-password', '/delete-user'] as const) {
      let sawUnauth429 = false;
      for (let i = 1; i <= 105; i++) {
        const res = await h.post(path, body);
        if (res.status === 429) {
          sawUnauth429 = true;
          break;
        }
      }
      expect(sawUnauth429, `${path} unauth flood`).toBe(true);
      for (let i = 1; i <= 5; i++) {
        expect((await h.post(path, body, session)).status, `${path} signed-in ${i}`).not.toBe(429);
      }
      expect((await h.post(path, body, session)).status, `${path} signed-in 6`).toBe(429);
    }
  }, 30_000);

  it('does not return 429 on /reset-password when the IP cannot be resolved', async () => {
    const h = await createHarness(['10.0.0.1']);
    for (let i = 1; i <= 105; i++) {
      const res = await h.post('/reset-password', {
        token: `bad-token-${i}`,
        newPassword: 'updated-password-123',
      });
      expect(res.status, `reset ${i}`).not.toBe(429);
    }
  }, 30_000);

  it('lets everybody open the link from a reset email when no client IP can be read', async () => {
    const h = await createHarness(['10.0.0.1']);
    for (let i = 1; i <= 105; i++) {
      const res = await h.auth.handler(
        new Request(`${SITE_URL}/api/auth/reset-password/some-token-${i}?callbackURL=%2F`),
      );
      expect(res.status, `open ${i}`).not.toBe(429);
    }
  }, 30_000);
});

describe('A-7 sign-in IP+email scoping and canonical IP normalisation', () => {
  it('normalises IPv4-mapped IPv6 and uppercase IPv6 in resolveClientIpFromXff', () => {
    expect(resolveClientIpFromXff('::ffff:203.0.113.10, 10.0.0.1', ['10.0.0.1'])).toBe(
      '203.0.113.10',
    );
    expect(resolveClientIpFromXff('::FFFF:203.0.113.10, 10.0.0.1', ['10.0.0.1'])).toBe(
      '203.0.113.10',
    );
    expect(resolveClientIpFromXff('2001:0DB8:0000:0000::1, 10.0.0.1', ['10.0.0.1'])).toBe(
      '2001:db8::1',
    );
  });

  it('prevents one attacker IP from locking out victim email for another IP', async () => {
    const h = await createHarness(['10.0.0.1']);
    await h.createVerifiedUser('victim@example.com');

    for (let i = 1; i <= 5; i++) {
      const res = await h.post(
        '/sign-in/email',
        { email: 'victim@example.com', password: 'wrong-password-123' },
        { 'x-forwarded-for': '203.0.113.10, 10.0.0.1' },
      );
      expect(res.status, `bad ${i}`).toBe(401);
    }

    const attackerBlocked = await h.post(
      '/sign-in/email',
      { email: 'victim@example.com', password: 'wrong-password-123' },
      { 'x-forwarded-for': '203.0.113.10, 10.0.0.1' },
    );
    expect(attackerBlocked.status).toBe(429);

    const mappedSameKey = await h.post(
      '/sign-in/email',
      { email: 'victim@example.com', password: 'wrong-password-123' },
      { 'x-forwarded-for': '::ffff:203.0.113.10, 10.0.0.1' },
    );
    expect(mappedSameKey.status).toBe(429);

    const victimOtherIp = await h.post(
      '/sign-in/email',
      { email: 'victim@example.com', password: PASSWORD },
      { 'x-forwarded-for': '203.0.113.20, 10.0.0.1' },
    );
    expect(victimOtherIp.status).toBe(200);

    const rlKeys = (await h.db.select({ key: rateLimits.key }).from(rateLimits)).map((r) => r.key);
    const signInEmailKeys = rlKeys.filter((k) => k.startsWith('email-rl:/sign-in/email:'));
    expect(signInEmailKeys).toHaveLength(2);
  }, 20_000);
});
