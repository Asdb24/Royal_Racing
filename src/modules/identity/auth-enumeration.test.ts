import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { createAuth } from './auth';
import { hashEmailKey } from './rate-limit';

const TEST_SECRET = 'hunt-enum-secret-0123456789abcdef012';
const SITE_URL = 'http://localhost:3000';
const PASSWORD = 'strong-password-123';

async function createAuthHarness(trustedProxies: string[] = ['10.0.0.1']) {
  const db = await createTestDb();
  const mails: Array<{ to: string; subject: string; text: string }> = [];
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
  const flush = async () => {
    while (pending.length > 0) await Promise.all(pending.splice(0, pending.length));
  };
  const createUser = async (email: string, verified: boolean) => {
    const res = await post('/sign-up/email', { name: 'Existing User', email, password: PASSWORD });
    expect(res.status).toBe(200);
    await flush();
    if (verified) {
      await db.update(users).set({ emailVerified: true }).where(eq(users.email, email));
    }
  };
  return { db, auth, mails, post, flush, createUser };
}

describe('email enumeration via auth response shape and status', () => {
  it('returns identical shape for /sign-up/email (new vs existing verified vs existing unverified)', async () => {
    const h = await createAuthHarness();
    await h.createUser('verified@example.com', true);
    await h.createUser('unverified@example.com', false);

    const newRes = await h.post(
      '/sign-up/email',
      { name: 'Alice', email: 'brandnew@example.com', password: PASSWORD },
      { 'x-forwarded-for': '198.51.100.1, 10.0.0.1' },
    );
    const verifiedRes = await h.post(
      '/sign-up/email',
      { name: 'Alice', email: 'verified@example.com', password: PASSWORD },
      { 'x-forwarded-for': '198.51.100.2, 10.0.0.1' },
    );
    const unverifiedRes = await h.post(
      '/sign-up/email',
      { name: 'Alice', email: 'unverified@example.com', password: PASSWORD },
      { 'x-forwarded-for': '198.51.100.3, 10.0.0.1' },
    );
    await h.flush();

    const newJson = (await newRes.json()) as Record<string, unknown>;
    const verJson = (await verifiedRes.json()) as Record<string, unknown>;
    const unvJson = (await unverifiedRes.json()) as Record<string, unknown>;

    expect(verifiedRes.status).toBe(newRes.status);
    expect(unverifiedRes.status).toBe(newRes.status);
    expect(Object.keys(verJson).sort()).toEqual(Object.keys(newJson).sort());
    expect(Object.keys(unvJson).sort()).toEqual(Object.keys(newJson).sort());
    // Inspect whether user object exposes distinct fields (e.g. emailVerified or real user.id)
    const newUser = newJson.user as Record<string, unknown> | undefined;
    const verUser = verJson.user as Record<string, unknown> | undefined;
    expect(Boolean(verUser?.emailVerified)).toBe(Boolean(newUser?.emailVerified));
    // Verify Set-Cookie presence matches
    expect(verifiedRes.headers.getSetCookie().length).toBe(newRes.headers.getSetCookie().length);
  }, 20_000);
});

describe('email enumeration via reset and verification endpoints', () => {
  it('returns identical response for /request-password-reset and /send-verification-email', async () => {
    const h = await createAuthHarness();
    await h.createUser('exists@example.com', true);
    await h.createUser('exists-unv@example.com', false);

    const resetEx = await h.post(
      '/request-password-reset',
      { email: 'exists@example.com', redirectTo: `${SITE_URL}/reset` },
      { 'x-forwarded-for': '198.51.100.10, 10.0.0.1' },
    );
    const resetNo = await h.post(
      '/request-password-reset',
      { email: 'missing@example.com', redirectTo: `${SITE_URL}/reset` },
      { 'x-forwarded-for': '198.51.100.11, 10.0.0.1' },
    );
    expect(resetEx.status).toBe(resetNo.status);
    expect(await resetEx.json()).toEqual(await resetNo.json());

    const verEx = await h.post(
      '/send-verification-email',
      { email: 'exists@example.com', callbackURL: `${SITE_URL}/verify` },
      { 'x-forwarded-for': '198.51.100.12, 10.0.0.1' },
    );
    const verUnv = await h.post(
      '/send-verification-email',
      { email: 'exists-unv@example.com', callbackURL: `${SITE_URL}/verify` },
      { 'x-forwarded-for': '198.51.100.13, 10.0.0.1' },
    );
    const verNo = await h.post(
      '/send-verification-email',
      { email: 'missing@example.com', callbackURL: `${SITE_URL}/verify` },
      { 'x-forwarded-for': '198.51.100.14, 10.0.0.1' },
    );
    expect(verEx.status).toBe(verNo.status);
    expect(verUnv.status).toBe(verNo.status);
    const verNoJson = await verNo.json();
    expect(await verEx.json()).toEqual(verNoJson);
    expect(await verUnv.json()).toEqual(verNoJson);
  }, 20_000);
});

describe('hashEmailKey and auth path case or alias handling', () => {
  it('checks email normalization edge cases in hashEmailKey', () => {
    const base = hashEmailKey('/sign-in/email', 'alice@example.com', '203.0.113.1');
    const upper = hashEmailKey('/sign-in/email', '  ALICE@EXAMPLE.COM  ', '203.0.113.1');
    expect(upper).toBe(base);
    // Over-254 char email returns null (bypasses email-rl)
    const longEmail = `${'a'.repeat(250)}@example.com`;
    expect(hashEmailKey('/sign-in/email', longEmail, '203.0.113.1')).toBeNull();
  });

  it('rejects or rate-limits uppercase /SIGN-IN/EMAIL and very long passwords', async () => {
    const h = await createAuthHarness(['10.0.0.1']);
    const upperStatuses: number[] = [];
    for (let i = 1; i <= 7; i++) {
      const res = await h.post(
        '/SIGN-IN/EMAIL',
        { email: `up${i}@example.com`, password: 'wrong-password-123' },
        { 'x-forwarded-for': '203.0.113.90, 10.0.0.1' },
      );
      upperStatuses.push(res.status);
    }
    const non404 = upperStatuses.filter((s) => s !== 404);
    if (non404.length > 0) {
      expect(non404).toContain(429);
    }

    const hugePw = await h.post(
      '/sign-up/email',
      { name: 'Big', email: 'bigpw@example.com', password: 'A'.repeat(10_000) },
      { 'x-forwarded-for': '203.0.113.91, 10.0.0.1' },
    );
    expect(hugePw.status).toBe(400);
  }, 20_000);
});
