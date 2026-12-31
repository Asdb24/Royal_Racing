import { eq } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { checkIns, raceDays, sessions, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { runDemoReset, signInDemoRole } from './index';

const AUTH_SECRET = 'proxy-rl-auth-secret-0123456789abcdef';
const SITE_URL = 'http://localhost:3220';

async function seedRaceDayAndStaff(db: Db) {
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo-ci', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo-ci',
  }).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-ci-day', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date(Date.now() + 10 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  await db.insert(users).values([
    { id: 'demo-gate-exp', name: 'Exp Demo Gate', email: 'exp-gate@demo.invalid', emailVerified: true, role: 'gate', isDemo: true, demoKind: 'gate', demoExpiresAt: new Date(Date.now() - 60_000) },
    { id: 'demo-gate-live', name: 'Live Demo Gate', email: 'live-gate@demo.invalid', emailVerified: true, role: 'gate', isDemo: true, demoKind: 'gate', demoExpiresAt: new Date(Date.now() + 86_400_000) },
    { id: 'real-gate', name: 'Real Gate', email: 'real-gate@example.com', emailVerified: true, role: 'gate', isDemo: false },
  ]);
  return day!;
}

beforeEach(() => {
  vi.stubEnv('DEMO_MODE', 'true');
});

it('P2-5: deletes expired demo staff check_ins and user without leaving orphan rows', async () => {
    const db = await createTestDb();
    const day = await seedRaceDayAndStaff(db);
    await db.insert(checkIns).values([
      { ticketId: null, raceDayId: day.id, staffId: 'demo-gate-exp', gate: 'main', result: 'invalid', reason: 'bad_code' },
      { ticketId: null, raceDayId: day.id, staffId: 'real-gate', gate: 'main', result: 'invalid', reason: 'bad_code' },
    ]);

    const res = await runDemoReset(db, { demoMode: true, dataDir: null });
    expect(res.ok).toBe(true);

    expect(await db.select().from(users).where(eq(users.id, 'demo-gate-exp'))).toHaveLength(0);
    const remaining = await db.select().from(checkIns);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.staffId).toBe('real-gate');
  });

  it('deletes invalid check_ins created by unexpired demo staff while keeping real staff rows', async () => {
    const db = await createTestDb();
    const day = await seedRaceDayAndStaff(db);
    await db.insert(checkIns).values([
      { ticketId: null, raceDayId: day.id, staffId: 'demo-gate-live', gate: 'north', result: 'invalid', reason: 'unknown_qr' },
      { ticketId: null, raceDayId: day.id, staffId: 'real-gate', gate: 'north', result: 'invalid', reason: 'unknown_qr' },
    ]);

    const res = await runDemoReset(db, { demoMode: true, dataDir: null });
    expect(res.ok).toBe(true);

    expect(await db.select().from(users).where(eq(users.id, 'demo-gate-live'))).toHaveLength(1);
    const remaining = await db.select().from(checkIns);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.staffId).toBe('real-gate');
  });

  it('applies strict 10/10m limit and session cap to unresolved-proxy without sharing direct bucket', async () => {
    const db = await createTestDb();
    const unresolved = (overrides: { maxActiveSessionsPerIp?: number } = {}) =>
      signInDemoRole(db, {
        demoMode: true, role: 'customer', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL,
        clientIp: null, trustedProxiesConfigured: true, ...overrides,
      });

    for (let i = 0; i < 10; i += 1) {
      const res = await unresolved();
      expect(res.ok).toBe(true);
    }
    const eleventh = await unresolved();
    expect(eleventh).toEqual({ ok: false, error: 'RATE_LIMITED' });

    const storedIps = await db.select({ ipAddress: sessions.ipAddress }).from(sessions);
    expect(storedIps).toHaveLength(10);
    expect(storedIps.every((row) => row.ipAddress === 'unresolved-proxy')).toBe(true);

    const directRes = await signInDemoRole(db, {
      demoMode: true, role: 'customer', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL,
      clientIp: null, trustedProxiesConfigured: false,
    });
    expect(directRes.ok).toBe(true);
    if (!directRes.ok) return;
    const [directRow] = await db.select({ ipAddress: sessions.ipAddress }).from(sessions).where(eq(sessions.token, directRes.value.sessionToken));
    expect(directRow?.ipAddress).toBe('direct');
  });

  it('does not let a proxied visitor use the shared direct bucket', async () => {
    const db = await createTestDb();
    const res = await signInDemoRole(db, {
      demoMode: true, role: 'customer', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL,
      clientIp: 'direct', trustedProxiesConfigured: true,
    });
    expect(res.ok).toBe(true);
    const [row] = await db.select({ ipAddress: sessions.ipAddress }).from(sessions);
    expect(row?.ipAddress).toBe('unresolved-proxy');
  });

  it('enforces maxActiveSessionsPerIp for unresolved-proxy while leaving direct uncapped', async () => {
    const db = await createTestDb();
    const first = await signInDemoRole(db, {
      demoMode: true, role: 'customer', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL,
      clientIp: null, trustedProxiesConfigured: true, maxActiveSessionsPerIp: 1,
    });
    expect(first.ok).toBe(true);

    const second = await signInDemoRole(db, {
      demoMode: true, role: 'customer', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL,
      clientIp: null, trustedProxiesConfigured: true, maxActiveSessionsPerIp: 1,
    });
    expect(second).toEqual({ ok: false, error: 'TOO_MANY_SESSIONS_FOR_IP' });

    const directOne = await signInDemoRole(db, {
      demoMode: true, role: 'customer', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL,
      clientIp: null, trustedProxiesConfigured: false, maxActiveSessionsPerIp: 1,
    });
    const directTwo = await signInDemoRole(db, {
      demoMode: true, role: 'customer', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL,
      clientIp: null, trustedProxiesConfigured: false, maxActiveSessionsPerIp: 1,
    });
    expect(directOne.ok && directTwo.ok).toBe(true);
  });

  it('passes trustedProxiesConfigured from demoSignInAction based on TRUSTED_PROXIES', async () => {
    vi.resetModules();
    const captured: Array<Record<string, unknown>> = [];
    let proxies: string[] = ['10.0.0.1/32'];

    vi.doMock('@/db/client', () => ({ db: () => ({}) }));
    vi.doMock('@/env', () => ({
      isDemoMode: () => true,
      env: () => ({
        DEMO_MODE: true,
        SITE_URL,
        AUTH_SECRET,
        TRUSTED_PROXIES: proxies,
      }),
    }));
    vi.doMock('next/headers', () => ({
      headers: async () => new Headers({ 'user-agent': 'vitest' }),
      cookies: async () => ({ set: vi.fn() }),
    }));
    vi.doMock('next/navigation', () => ({ notFound: vi.fn(), redirect: vi.fn() }));
    vi.doMock('next-intl/server', () => ({ getTranslations: async () => (k: string) => k }));
    vi.doMock('@/modules/identity', () => ({
      getViewer: async () => null,
      safeNext: () => '/',
    }));
    vi.doMock('@/app/[locale]/(account)/_actions/auth-bridge', () => ({
      callAuthApi: vi.fn(async () => ({ status: 200 })),
    }));
    vi.doMock('@/modules/demo', () => ({
      signInDemoRole: async (_db: unknown, input: Record<string, unknown>) => {
        captured.push(input);
        return { ok: false, error: 'RATE_LIMITED' };
      },
    }));

    const { demoSignInAction } = await import('@/app/[locale]/(account)/_actions/demo-actions');
    const fd = new FormData();
    fd.set('locale', 'en');
    fd.set('role', 'customer');

    await demoSignInAction({ status: 'idle', error: null, message: '' }, fd);
    proxies = [];
    await demoSignInAction({ status: 'idle', error: null, message: '' }, fd);

    expect(captured).toHaveLength(2);
    expect(captured[0]?.trustedProxiesConfigured).toBe(true);
    expect(captured[1]?.trustedProxiesConfigured).toBe(false);
    vi.doUnmock('@/db/client');
    vi.doUnmock('@/env');
    vi.doUnmock('next/headers');
    vi.doUnmock('next/navigation');
    vi.doUnmock('next-intl/server');
    vi.doUnmock('@/modules/identity');
    vi.doUnmock('@/app/[locale]/(account)/_actions/auth-bridge');
    vi.doUnmock('@/modules/demo');
    vi.resetModules();
  });
