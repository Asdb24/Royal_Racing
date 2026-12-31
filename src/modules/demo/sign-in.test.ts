import fs from 'node:fs';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { accounts, orders, raceDays, sessions, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { getSharedAuth, getViewer } from '@/modules/identity';
import * as demoModule from './index';
import { signInDemoRole, type DemoRole } from './index';
import { enableDemoModeForTest } from './demo-test-fixtures';

enableDemoModeForTest();

const AUTH_SECRET = 'demo-test-auth-secret-0123456789abcdef';
const SITE_URL = 'http://localhost:3220';

async function seedVenueAndDay(db: Awaited<ReturnType<typeof createTestDb>>) {
  const [venue] = await db.insert(venues).values({
    slug: 'churchill-downs', nameEn: 'Churchill Downs', country: 'US', region: 'Kentucky',
    timezone: 'America/Kentucky/Louisville', lat: 38.2, lng: -85.77, surface: ['dirt'],
    direction: 'left', disciplines: ['gallop'], organiser: 'US', status: 'active',
    sourceUrl: 'https://www.churchilldowns.com',
  }).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'churchill-2027-05-01', venueId: venue!.id, onDate: '2027-05-01',
    firstRaceAt: new Date(Date.now() + 10 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  return day!;
}

it('returns DEMO_MODE_DISABLED when demoMode is false', async () => {
  const db = await createTestDb();
  const res = await signInDemoRole(db, { demoMode: false, role: 'customer', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL });
  expect(res).toEqual({ ok: false, error: 'DEMO_MODE_DISABLED' });
  expect(await db.select().from(users)).toHaveLength(0);
  expect(await db.select().from(sessions)).toHaveLength(0);
});

it('creates isolated 24h .invalid customer accounts with zero passwords and isolates orders', async () => {
  const db = await createTestDb();
  const day = await seedVenueAndDay(db);
  const r1 = await signInDemoRole(db, { demoMode: true, role: 'customer', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL, clientIp: '198.51.100.10' });
  const r2 = await signInDemoRole(db, { demoMode: true, role: 'customer', locale: 'ja', authSecret: AUTH_SECRET, siteUrl: SITE_URL, clientIp: '198.51.100.11' });
  expect(r1.ok && r2.ok).toBe(true);
  if (!r1.ok || !r2.ok) return;

  expect(r1.value.userId).not.toBe(r2.value.userId);
  expect(await db.select().from(accounts)).toHaveLength(0);
  for (const u of await db.select().from(users)) {
    expect(u).toMatchObject({ isDemo: true, demoKind: 'customer' });
    expect(u.email.endsWith('.invalid')).toBe(true);
    const ttlMs = u.demoExpiresAt!.getTime() - Date.now();
    expect(ttlMs).toBeGreaterThan(23 * 3_600_000);
    expect(ttlMs).toBeLessThan(25 * 3_600_000);
  }
  const viewer1 = await getViewer(db, new Headers({ cookie: `${r1.value.cookieName}=${r1.value.signedCookieValue}` }), { secret: AUTH_SECRET, siteUrl: SITE_URL });
  expect(viewer1).toMatchObject({ id: r1.value.userId, isDemo: true, demoKind: 'customer' });

  await db.insert(orders).values({ code: 'RR23456789', userId: r1.value.userId, raceDayId: day.id, status: 'pending', currency: 'USD', totalMinor: 12000, locale: 'en', expiresAt: new Date(Date.now() + 600_000), isDemo: true });
  expect(await db.select().from(orders).where(eq(orders.userId, r2.value.userId))).toHaveLength(0);
});

it('creates isolated 24h demo accounts and sessions across customer, gate, and admin roles', async () => {
  const db = await createTestDb();
  const auth = getSharedAuth(db, { secret: AUTH_SECRET, siteUrl: SITE_URL });
  const roles: readonly DemoRole[] = ['customer', 'gate', 'admin'];

  for (const role of roles) {
    const first = await signInDemoRole(db, {
      demoMode: true, role, locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL,
      clientIp: '198.51.100.20', userAgent: `${role}-device-one`,
    });
    const second = await signInDemoRole(db, {
      demoMode: true, role, locale: 'vi', authSecret: AUTH_SECRET, siteUrl: SITE_URL,
      clientIp: '198.51.100.21', userAgent: `${role}-device-two`,
    });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;

    expect(first.value.userId).not.toBe(second.value.userId);
    const headers1 = new Headers({ cookie: `${first.value.cookieName}=${first.value.signedCookieValue}` });
    const headers2 = new Headers({ cookie: `${second.value.cookieName}=${second.value.signedCookieValue}` });
    const list1 = await auth.api.listSessions({ headers: headers1 });
    const list2 = await auth.api.listSessions({ headers: headers2 });

    expect(list1).toHaveLength(1);
    expect(list2).toHaveLength(1);
    expect(list1[0]?.token).toBe(first.value.sessionToken);
    expect(list1[0]?.ipAddress).toBe('198.51.100.20');
    expect(list1[0]?.userAgent).toBe(`${role}-device-one`);
    expect(list2[0]?.token).toBe(second.value.sessionToken);
    expect(list1.some((s) => s.id === list2[0]?.id || s.token === second.value.sessionToken)).toBe(false);

    // Attempting to revoke the other visitor's session token as user 1 must not sign user 2 out.
    const revokeRes = await auth.api.revokeSession({ headers: headers1, body: { token: second.value.sessionToken } });
    expect(revokeRes).toEqual({ status: true });
    const viewer2After = await getViewer(db, headers2, { secret: AUTH_SECRET, siteUrl: SITE_URL });
    expect(viewer2After?.id).toBe(second.value.userId);
  }

  const allUsers = await db.select().from(users);
  expect(allUsers).toHaveLength(6);
  expect(await db.select().from(accounts)).toHaveLength(0);
  for (const u of allUsers) {
    expect(u.isDemo).toBe(true);
    expect(u.email.endsWith('.invalid')).toBe(true);
    expect(u.demoExpiresAt).not.toBeNull();
    const ttlMs = u.demoExpiresAt!.getTime() - Date.now();
    expect(ttlMs).toBeGreaterThan(23 * 3_600_000);
    expect(ttlMs).toBeLessThan(25 * 3_600_000);
  }
});

it('enforces per-IP rate limit and total active demo session cap', async () => {
  const db = await createTestDb();
  for (let i = 0; i < 2; i += 1) {
    expect((await signInDemoRole(db, { demoMode: true, role: 'customer', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL, clientIp: '203.0.113.5', maxRequestsPerIp: 2 })).ok).toBe(true);
  }
  expect(await signInDemoRole(db, { demoMode: true, role: 'customer', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL, clientIp: '203.0.113.5', maxRequestsPerIp: 2 })).toEqual({ ok: false, error: 'RATE_LIMITED' });
  expect(await signInDemoRole(db, { demoMode: true, role: 'customer', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL, clientIp: '203.0.113.99', maxActiveSessions: 2 })).toEqual({ ok: false, error: 'TOO_MANY_SESSIONS' });
});

it('does not count every visitor as one when their address is unknown', async () => {
  const db = await createTestDb();
  const enter = (clientIp: string | null) => signInDemoRole(db, {
    demoMode: true, role: 'customer', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL, clientIp, maxActiveSessionsPerIp: 1,
  });
  for (let i = 0; i < 12; i += 1) expect((await enter(null)).ok).toBe(true);
  expect((await enter('203.0.113.7')).ok).toBe(true);
  expect(await enter('203.0.113.7')).toEqual({ ok: false, error: 'TOO_MANY_SESSIONS_FOR_IP' });
});

it('rejects expired demo sessions in getViewer for all three roles', async () => {
  const db = await createTestDb();
  const roles: readonly DemoRole[] = ['customer', 'gate', 'admin'];
  for (const role of roles) {
    const res = await signInDemoRole(db, { demoMode: true, role, locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    await db.execute(sql`UPDATE users SET demo_expires_at = clock_timestamp() - interval '1 minute' WHERE id = ${res.value.userId}`);
    expect(await getViewer(db, new Headers({ cookie: `${res.value.cookieName}=${res.value.signedCookieValue}` }), { secret: AUTH_SECRET, siteUrl: SITE_URL })).toBeNull();
  }
});

it('sets __Secure cookie prefix for https SITE_URL and rejects invalid role', async () => {
  const db = await createTestDb();
  expect(await signInDemoRole(db, { demoMode: true, role: 'superuser', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL })).toEqual({ ok: false, error: 'INVALID_ROLE' });
  const secure = await signInDemoRole(db, { demoMode: true, role: 'customer', locale: 'en', authSecret: AUTH_SECRET, siteUrl: 'https://royal.example' });
  expect(secure.ok).toBe(true);
  if (!secure.ok) return;
  expect(secure.value.cookieName).toBe('__Secure-better-auth.session_token');
  expect(secure.value.cookieSecure).toBe(true);
});

it('caps live demo sessions per IP while allowing other IPs and exposes raised default caps', async () => {
  expect((demoModule as Record<string, unknown>).DEFAULT_MAX_ACTIVE_SESSIONS).toBe(5000);
  expect((demoModule as Record<string, unknown>).DEFAULT_MAX_ACTIVE_SESSIONS_PER_IP).toBe(20);

  const db = await createTestDb();
  const s1 = await signInDemoRole(db, {
    demoMode: true, role: 'customer', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL,
    clientIp: '198.51.100.77', maxRequestsPerIp: 10, maxActiveSessionsPerIp: 2, maxActiveSessions: 50,
  } as Parameters<typeof signInDemoRole>[1]);
  const s2 = await signInDemoRole(db, {
    demoMode: true, role: 'admin', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL,
    clientIp: '198.51.100.77', maxRequestsPerIp: 10, maxActiveSessionsPerIp: 2, maxActiveSessions: 50,
  } as Parameters<typeof signInDemoRole>[1]);
  expect(s1.ok && s2.ok).toBe(true);
  if (!s1.ok || !s2.ok) return;

  const blocked = await signInDemoRole(db, {
    demoMode: true, role: 'gate', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL,
    clientIp: '198.51.100.77', maxRequestsPerIp: 10, maxActiveSessionsPerIp: 2, maxActiveSessions: 50,
  } as Parameters<typeof signInDemoRole>[1]);
  expect(blocked).toEqual({ ok: false, error: 'TOO_MANY_SESSIONS_FOR_IP' });

  const otherIp = await signInDemoRole(db, {
    demoMode: true, role: 'customer', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL,
    clientIp: '203.0.113.88', maxRequestsPerIp: 10, maxActiveSessionsPerIp: 2, maxActiveSessions: 50,
  } as Parameters<typeof signInDemoRole>[1]);
  expect(otherIp.ok).toBe(true);

  await db.delete(sessions).where(eq(sessions.token, s1.value.sessionToken));
  const afterSignOut = await signInDemoRole(db, {
    demoMode: true, role: 'gate', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL,
    clientIp: '198.51.100.77', maxRequestsPerIp: 10, maxActiveSessionsPerIp: 2, maxActiveSessions: 50,
  } as Parameters<typeof signInDemoRole>[1]);
  expect(afterSignOut.ok).toBe(true);

  for (const locale of ['en', 'ja', 'vi'] as const) {
    const raw = fs.readFileSync(path.resolve(process.cwd(), `messages/${locale}/common.json`), 'utf8');
    const json = JSON.parse(raw) as { demo?: { errors?: Record<string, string> } };
    const msg = json.demo?.errors?.TOO_MANY_SESSIONS_FOR_IP ?? '';
    expect(msg.trim().length, `missing TOO_MANY_SESSIONS_FOR_IP copy for ${locale}`).toBeGreaterThan(20);
  }
});

it('lets a signed-in demo user switch roles when IP and global caps are full without letting real ids bypass caps', async () => {
  const db = await createTestDb();
  const ip = '198.51.100.90';
  const first = await signInDemoRole(db, {
    demoMode: true, role: 'customer', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL,
    clientIp: ip, maxActiveSessionsPerIp: 1, maxActiveSessions: 1,
  });
  expect(first.ok).toBe(true);
  if (!first.ok) return;

  const switched = await signInDemoRole(db, {
    demoMode: true, role: 'admin', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL,
    clientIp: ip, maxActiveSessionsPerIp: 1, maxActiveSessions: 1,
    replacingDemoUserId: first.value.userId,
  });
  expect(switched.ok).toBe(true);
  if (!switched.ok) return;
  expect(await db.select().from(sessions).where(eq(sessions.token, first.value.sessionToken))).toHaveLength(0);
  expect(await db.select().from(sessions).where(eq(sessions.token, switched.value.sessionToken))).toHaveLength(1);

  await db.insert(users).values({
    id: 'real-switch-user', name: 'Real', email: 'real-switch@example.com', emailVerified: true, role: 'customer', isDemo: false,
  });
  const realBypass = await signInDemoRole(db, {
    demoMode: true, role: 'gate', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL,
    clientIp: ip, maxActiveSessionsPerIp: 1, maxActiveSessions: 1,
    replacingDemoUserId: 'real-switch-user',
  });
  expect(realBypass).toEqual({ ok: false, error: 'TOO_MANY_SESSIONS_FOR_IP' });

  const other = await signInDemoRole(db, {
    demoMode: true, role: 'gate', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL,
    clientIp: ip, maxActiveSessionsPerIp: 2, maxActiveSessions: 2,
  });
  expect(other.ok).toBe(true);
  const failSwitch = await signInDemoRole(db, {
    demoMode: true, role: 'gate', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL,
    clientIp: ip, maxActiveSessionsPerIp: 1, maxActiveSessions: 1,
    replacingDemoUserId: switched.value.userId,
  });
  expect(failSwitch).toEqual({ ok: false, error: 'TOO_MANY_SESSIONS_FOR_IP' });
  expect(await db.select().from(sessions).where(eq(sessions.token, switched.value.sessionToken))).toHaveLength(1);
});
