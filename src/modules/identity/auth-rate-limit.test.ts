import { spawnSync } from 'node:child_process';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { queryRows, type Db } from '@/db/client';
import { rateLimits, sessions, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { createAuth } from './auth';
import { consumeQuota } from './rate-limit';

const TEST_SECRET = 'rate-limit-test-secret-0123456789abcd';
const SITE_URL = 'http://localhost:3000';
const PASSWORD = 'strong-password-123';

interface Harness {
  db: Db;
  auth: ReturnType<typeof createAuth>;
  mails: Array<{ to: string; text: string }>;
  pending: Promise<void>[];
  flush(): Promise<void>;
  post(path: string, body: Record<string, unknown>, headers?: HeadersInit): Promise<Response>;
  createVerifiedUser(email: string, name?: string): Promise<string>;
}

async function createHarness(trustedProxies: string[] = []): Promise<Harness> {
  const db = await createTestDb();
  const mails: Array<{ to: string; text: string }> = [];
  const pending: Promise<void>[] = [];
  const auth = createAuth({
    db,
    secret: TEST_SECRET,
    siteUrl: SITE_URL,
    trustedProxies,
    mailer: {
      async send(mail) {
        mails.push(mail);
      },
    },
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

  return { db, auth, mails, pending, flush, post, createVerifiedUser };
}

function cookieHeader(res: Response): Headers {
  const raw = res.headers.getSetCookie?.() ?? [];
  return new Headers({ cookie: raw.map((entry) => entry.split(';')[0]).join('; ') });
}

describe('identity rate limit without trusted proxies', () => {
  it('allows 12 distinct users to sign in within one minute', async () => {
    const h = await createHarness([]);
    for (let i = 1; i <= 12; i++) {
      await h.createVerifiedUser(`u${i}@example.com`, `User ${i}`);
    }
    for (let i = 1; i <= 12; i++) {
      const res = await h.post('/sign-in/email', { email: `u${i}@example.com`, password: PASSWORD });
      expect(res.status, `user ${i}`).toBe(200);
    }
  }, 20_000);

  it('does not block /get-session after 100 calls in one minute', async () => {
    const h = await createHarness([]);
    await h.createVerifiedUser('sess@example.com');
    const signIn = await h.post('/sign-in/email', { email: 'sess@example.com', password: PASSWORD });
    const headers = cookieHeader(signIn);
    for (let i = 0; i < 105; i++) {
      const res = await h.auth.handler(new Request(`${SITE_URL}/api/auth/get-session`, { headers }));
      expect(res.status, `call ${i + 1}`).toBe(200);
    }
  }, 20_000);

  it('does not trigger Better Auth default 3/10s bucket on sign-up or change-password', async () => {
    const h = await createHarness([]);
    const cookies: Headers[] = [];
    for (let i = 1; i <= 4; i++) {
      await h.createVerifiedUser(`cp${i}@example.com`);
      const signIn = await h.post('/sign-in/email', { email: `cp${i}@example.com`, password: PASSWORD });
      expect(signIn.status).toBe(200);
      cookies.push(cookieHeader(signIn));
    }
    for (let i = 0; i < 4; i++) {
      const res = await h.post(
        '/change-password',
        { currentPassword: PASSWORD, newPassword: 'updated-strong-password-456' },
        cookies[i],
      );
      expect(res.status, `change-password ${i + 1}`).toBe(200);
    }
  }, 20_000);
});

describe('identity rate limit with TRUSTED_PROXIES', () => {
  it('parses x-forwarded-for right-to-left, enforces per-IP limits, and ignores x-real-ip', async () => {
    const h = await createHarness(['10.0.0.1']);
    for (let i = 1; i <= 7; i++) {
      await h.createVerifiedUser(`ip${i}@example.com`);
    }

    for (let i = 1; i <= 5; i++) {
      const res = await h.post(
        '/sign-in/email',
        { email: `ip${i}@example.com`, password: PASSWORD },
        { 'x-forwarded-for': `9.9.9.${i}, 203.0.113.7, 10.0.0.1` },
      );
      expect(res.status, `attempt ${i}`).toBe(200);
    }

    const sixth = await h.post(
      '/sign-in/email',
      { email: 'ip6@example.com', password: PASSWORD },
      { 'x-forwarded-for': '9.9.9.99, 203.0.113.7, 10.0.0.1', 'x-real-ip': '203.0.113.99' },
    );
    expect(sixth.status).toBe(429);

    const otherIp = await h.post(
      '/sign-in/email',
      { email: 'ip7@example.com', password: PASSWORD },
      { 'x-forwarded-for': '203.0.113.8, 10.0.0.1' },
    );
    expect(otherIp.status).toBe(200);

    const rlRows = await h.db.select({ key: rateLimits.key }).from(rateLimits);
    expect(rlRows.some((r) => r.key === '203.0.113.7|/sign-in/email')).toBe(true);

    const sessRows = await queryRows<{ ip_address: string | null }>(
      h.db,
      sql`SELECT ip_address FROM ${sessions}`,
    );
    expect(sessRows.some((r) => r.ip_address === '203.0.113.7')).toBe(true);

    const realIpOnly = await h.post(
      '/sign-in/email',
      { email: 'ip7@example.com', password: PASSWORD },
      { 'x-real-ip': '203.0.113.99' },
    );
    expect(realIpOnly.status).toBe(200);
    const spoofed = await queryRows<{ ip_address: string | null }>(
      h.db,
      sql`SELECT ip_address FROM ${sessions} WHERE ip_address = '203.0.113.99'`,
    );
    expect(spoofed).toHaveLength(0);
  });
});

describe('limits that last longer than a sign-in window', () => {
  it('has no web address of its own that a visitor could call', async () => {
    const h = await createHarness(['203.0.113.0/24']);
    const response = await h.auth.handler(new Request(`${SITE_URL}/api/auth/rate-limit-retention`));
    expect(response.status).toBe(404);
    expect(await h.db.select({ key: rateLimits.key }).from(rateLimits)).toEqual([]);
  });

  it('are still counted after the sign-in limiter cleans up', async () => {
    const h = await createHarness(['10.0.0.1']);
    await h.createVerifiedUser('cleanup@example.com');
    const signIn = () => h.post(
      '/sign-in/email',
      { email: 'cleanup@example.com', password: PASSWORD },
      { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' },
    );
    const minutesAgo = (minutes: number) => Date.now() - minutes * 60_000;
    expect((await signIn()).status).toBe(200);
    expect(await consumeQuota(h.db, 'transfer-rl:test', 3_600_000)).toBe(1);
    await h.db.update(rateLimits).set({ lastRequest: minutesAgo(50) }).where(eq(rateLimits.key, 'transfer-rl:test'));
    await h.db.update(rateLimits).set({ lastRequest: minutesAgo(5) }).where(eq(rateLimits.key, '203.0.113.7|/sign-in/email'));
    expect((await signIn()).status).toBe(200);
    await h.flush();
    expect(await consumeQuota(h.db, 'transfer-rl:test', 3_600_000)).toBe(2);
  });
});

describe('identity TRUSTED_PROXIES CIDR and validation', () => {
  it('supports CIDR entries in TRUSTED_PROXIES and rejects invalid ones', async () => {
    const h = await createHarness(['10.0.0.0/8']);
    await h.createVerifiedUser('cidr@example.com');
    const res = await h.post(
      '/sign-in/email',
      { email: 'cidr@example.com', password: PASSWORD },
      { 'x-forwarded-for': '198.51.100.42, 10.20.30.40' },
    );
    expect(res.status).toBe(200);
    const rows = await queryRows<{ ip_address: string | null }>(
      h.db,
      sql`SELECT ip_address FROM ${sessions} WHERE ip_address = '198.51.100.42'`,
    );
    expect(rows).toHaveLength(1);

    expect(() =>
      createAuth({
        db: h.db,
        secret: TEST_SECRET,
        siteUrl: SITE_URL,
        trustedProxies: ['not-an-ip'],
        mailer: { async send() {} },
        background: () => {},
      }),
    ).toThrow(/TRUSTED_PROXIES/);
  });
});

describe('identity rate limit in production mode', () => {
  it('does not collapse clients into no-trusted-ip when NODE_ENV=production', () => {
    const script = `
      import { createTestDb } from './src/db/testing.ts';
      import { users } from './src/db/schema/index.ts';
      import { eq } from 'drizzle-orm';
      import { createAuth } from './src/modules/identity/auth.ts';
      const secret = 'prod-rate-limit-secret-0123456789abcd';
      const url = 'http://localhost:3000';
      const pw = 'strong-password-123';
      async function runScenario(trustedProxies) {
        const db = await createTestDb();
        const auth = createAuth({ db, secret, siteUrl: url, trustedProxies, mailer: { async send() {} }, background: () => {} });
        const post = (p, body) => auth.handler(new Request(url + '/api/auth' + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify(body) }));
        for (let i = 1; i <= 12; i++) {
          const email = 'p' + i + '@example.com';
          const up = await post('/sign-up/email', { name: 'P' + i, email, password: pw });
          if (up.status !== 200) throw new Error('signup ' + i + ' status ' + up.status);
          await db.update(users).set({ emailVerified: true }).where(eq(users.email, email));
        }
        const statuses = [];
        for (let i = 1; i <= 12; i++) {
          statuses.push((await post('/sign-in/email', { email: 'p' + i + '@example.com', password: pw })).status);
        }
        let failStatuses = [];
        for (let i = 1; i <= 6; i++) {
          failStatuses.push((await post('/sign-in/email', { email: 'p1@example.com', password: 'wrong-password-123' })).status);
        }
        return { statuses, sixthFail: failStatuses[5] };
      }
      const noProxy = await runScenario([]);
      const missingXff = await runScenario(['10.0.0.1']);
      console.log(JSON.stringify({ noProxy, missingXff }));
    `;
    const cleanEnv: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'production' };
    delete cleanEnv.TEST;
    delete cleanEnv.VITEST;
    const proc = spawnSync(process.execPath, ['--import', './scripts/ts-loader.mjs', '--input-type=module'], {
      input: script,
      env: cleanEnv,
      encoding: 'utf8',
    });
    expect(proc.status, proc.stderr).toBe(0);
    const line = proc.stdout.trim().split(/\r?\n/).pop()!;
    const out = JSON.parse(line) as {
      noProxy: { statuses: number[]; sixthFail: number };
      missingXff: { statuses: number[]; sixthFail: number };
    };
    expect(out.noProxy.statuses).toEqual(Array(12).fill(200));
    expect(out.noProxy.sixthFail).toBe(429);
    expect(out.missingXff.statuses).toEqual(Array(12).fill(200));
    expect(out.missingXff.sixthFail).toBe(429);
  }, 60_000);
});
