import { eq } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { signInDemoRole } from '@/modules/demo';
import { withDemoModeEnv } from '@/modules/demo/demo-test-fixtures';
import { checkStaff } from '@/modules/gate/check-in-replay';
import { getSharedAuth, getViewer, registerAuthBackground } from '@/modules/identity';
import { requireActor, verifyActorRow } from './index';

const AUTH_SECRET = 'demo-off-auth-secret-0123456789abcdef';
const SITE_URL = 'http://localhost:3220';

async function createRealSessionCookie(db: Db, email: string): Promise<{ userId: string; cookie: string }> {
  registerAuthBackground((work) => {
    void work;
  });
  const auth = getSharedAuth(db, { secret: AUTH_SECRET, siteUrl: SITE_URL });
  const password = 'RealUserPass123!';
  const hdrs = new Headers({ origin: SITE_URL, 'user-agent': 'vitest', 'content-type': 'application/json' });
  const signUpRes = await auth.handler(
    new Request(`${SITE_URL}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: hdrs,
      body: JSON.stringify({ email, name: 'Real User', password, locale: 'en' }),
    }),
  );
  const signUp = (await signUpRes.json()) as { user: { id: string } };
  await db.update(users).set({ emailVerified: true, role: 'gate' }).where(eq(users.id, signUp.user.id));
  const signInRes = await auth.api.signInEmail({ asResponse: true, body: { email, password }, headers: hdrs });
  const pair = signInRes.headers
    .getSetCookie()
    .map((h) => h.split(';', 1)[0]!.trim())
    .find((p) => p.startsWith('better-auth.session_token=') || p.startsWith('__Secure-better-auth.session_token='));
  if (!pair) throw new Error('missing real session cookie');
  return { userId: signUp.user.id, cookie: pair };
}

async function createDemoSessionCookie(db: Db): Promise<{ userId: string; cookie: string }> {
  const res = await signInDemoRole(db, {
    demoMode: true,
    role: 'gate',
    locale: 'en',
    authSecret: AUTH_SECRET,
    siteUrl: SITE_URL,
    clientIp: '198.51.100.10',
  });
  if (!res.ok) throw new Error(`demo sign-in failed: ${res.error}`);
  const cookie = `${res.value.cookieName}=${res.value.signedCookieValue}`;
  return { userId: res.value.userId, cookie };
}

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
});

const OFF_VALUES: Array<string | undefined> = ['false', '0', '', undefined];

it('rejects unexpired demo sessions in getViewer when DEMO_MODE is off while allowing real sessions', async () => {
  const demo = await createDemoSessionCookie(db);
  const real = await createRealSessionCookie(db, 'real-viewer@example.com');

  for (const val of OFF_VALUES) {
    await withDemoModeEnv(val, async () => {
      expect(await getViewer(db, new Headers({ cookie: demo.cookie }), { secret: AUTH_SECRET, siteUrl: SITE_URL })).toBeNull();
      const realViewer = await getViewer(db, new Headers({ cookie: real.cookie }), { secret: AUTH_SECRET, siteUrl: SITE_URL });
      expect(realViewer?.id).toBe(real.userId);
      expect(realViewer?.isDemo).toBe(false);
    });
  }

  await withDemoModeEnv('true', async () => {
    const demoViewer = await getViewer(db, new Headers({ cookie: demo.cookie }), { secret: AUTH_SECRET, siteUrl: SITE_URL });
    expect(demoViewer?.id).toBe(demo.userId);
    expect(demoViewer?.isDemo).toBe(true);
  });
});

it('rejects demo users in verifyActorRow and requireActor when DEMO_MODE is off while allowing real users', async () => {
  const demoExpiresAt = new Date(Date.now() + 86_400_000);
  const demoRow = {
    id: 'u-demo',
    name: 'Demo',
    email: 'd@demo.invalid',
    emailVerified: true,
    role: 'gate' as const,
    locale: 'en' as const,
    isDemo: true,
    demoExpiresAt,
  };
  const realRow = { id: 'u-real', name: 'Real', email: 'r@example.com', emailVerified: true, role: 'gate' as const, locale: 'en' as const, isDemo: false };
  await db.insert(users).values([
    { ...demoRow, demoKind: 'gate', demoExpiresAt },
    realRow,
  ]);

  for (const val of OFF_VALUES) {
    await withDemoModeEnv(val, async () => {
      expect(verifyActorRow(demoRow, ['gate'])).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
      expect(await requireActor(db, demoRow, 'gate')).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
      expect(verifyActorRow(realRow, ['gate']).ok).toBe(true);
      expect((await requireActor(db, realRow, 'gate')).ok).toBe(true);
    });
  }

  await withDemoModeEnv('true', async () => {
    expect(verifyActorRow(demoRow, ['gate']).ok).toBe(true);
    expect((await requireActor(db, demoRow, 'gate')).ok).toBe(true);
  });
});

it('rejects demo staff in checkStaff when DEMO_MODE is off while allowing real staff', async () => {
  const demoStaff = {
    id: 'u-demo',
    email_verified: true,
    role: 'gate',
    is_demo: true,
    demo_expires_at: new Date(Date.now() + 86_400_000),
  };
  const realStaff = { id: 'u-real', email_verified: true, role: 'gate', is_demo: false };

  for (const val of OFF_VALUES) {
    await withDemoModeEnv(val, () => {
      expect(checkStaff(demoStaff)).toBe('UNAUTHENTICATED');
      expect(checkStaff(realStaff)).toBeNull();
    });
  }

  await withDemoModeEnv('true', () => {
    expect(checkStaff(demoStaff)).toBeNull();
  });
});
