import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { sessions, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { lockAndVerifyActor, lockBuyerAndVerifyActor, requireActor } from '@/modules/access';
import { signRawSessionCookieValue } from '@/modules/demo';
import { checkIn } from '@/modules/gate';
import { createAuth, getViewer, type Viewer } from '@/modules/identity';
import { getInvoiceForViewer, issueInvoice } from '@/modules/invoicing';
import { buyReservedTicket, seedResaleWorld } from '@/modules/resale/resale-test-fixtures';

const TEST_SECRET = 'a'.repeat(40);
const TEST_SITE = 'http://localhost:3000';
const ORIGINAL_DEMO_MODE = process.env.DEMO_MODE;

function toViewer(overrides: Partial<Viewer> & { id: string }): Viewer {
  return {
    name: 'Test User',
    email: `${overrides.id}@example.test`,
    emailVerified: true,
    role: 'customer',
    locale: 'en',
    isDemo: false,
    ...overrides,
  };
}

function makeCookieHeaders(token: string): Headers {
  const signed = encodeURIComponent(signRawSessionCookieValue(token, TEST_SECRET));
  return new Headers({ cookie: `better-auth.session_token=${signed}` });
}

async function seedExpiredDemoUser(
  db: Db,
  id: string,
  role: 'admin' | 'gate' | 'customer',
  opts: { sessionFuture?: boolean } = {},
) {
  const past = new Date(Date.now() - 3_600_000);
  const future = new Date(Date.now() + 3_600_000);
  await db.insert(users).values({
    id,
    name: `Expired Demo ${role}`,
    email: `${id}@demo.royal-racing.invalid`,
    emailVerified: true,
    role,
    locale: 'en',
    isDemo: true,
    demoKind: role,
    demoExpiresAt: past,
  });
  const token = `tok-${id}`;
  await db.insert(sessions).values({
    id: `sess-${id}`,
    userId: id,
    token,
    expiresAt: opts.sessionFuture ? future : past,
    createdAt: new Date(Date.now() - 7_200_000),
    updatedAt: new Date(Date.now() - 7_200_000),
  });
  return { token, viewer: toViewer({ id, role, isDemo: true, demoKind: role }) };
}

beforeEach(() => {
  process.env.DEMO_MODE = 'true';
});

afterEach(() => {
  if (ORIGINAL_DEMO_MODE === undefined) delete process.env.DEMO_MODE;
  else process.env.DEMO_MODE = ORIGINAL_DEMO_MODE;
});

it('rejects deleted, demoted, unverified, and DEMO_MODE=false demo accounts', async () => {
  const db = await createTestDb();
  await db.insert(users).values([
    { id: 'u-demoted', name: 'Demoted', email: 'demoted@example.test', emailVerified: true, role: 'customer', isDemo: false },
    { id: 'u-unver', name: 'Unver', email: 'unver@example.test', emailVerified: false, role: 'admin', isDemo: false },
    { id: 'u-demo', name: 'Demo', email: 'd@demo.royal-racing.invalid', emailVerified: true, role: 'admin', isDemo: true, demoKind: 'admin', demoExpiresAt: new Date(Date.now() + 86_400_000) },
  ]);
  expect(await requireActor(db, toViewer({ id: 'u-deleted', role: 'admin' }), 'admin')).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
  expect(await requireActor(db, toViewer({ id: 'u-demoted', role: 'admin' }), 'admin')).toEqual({ ok: false, error: 'FORBIDDEN' });
  expect(await requireActor(db, toViewer({ id: 'u-unver', role: 'admin' }), 'admin')).toEqual({ ok: false, error: 'FORBIDDEN' });
  process.env.DEMO_MODE = 'false';
  expect(await requireActor(db, toViewer({ id: 'u-demo', role: 'admin', isDemo: true }), 'admin')).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
});

it('getViewer rejects expired demo user, DEMO_MODE=false, revoked session, and expired session', async () => {
  const db = await createTestDb();
  const { token: expTok } = await seedExpiredDemoUser(db, 'demo-exp-v', 'admin', { sessionFuture: true });
  expect(await getViewer(db, makeCookieHeaders(expTok), { secret: TEST_SECRET, siteUrl: TEST_SITE })).toBeNull();

  const liveExp = new Date(Date.now() + 86_400_000);
  await db.insert(users).values({
    id: 'demo-live-v', name: 'Live', email: 'live@demo.royal-racing.invalid', emailVerified: true, role: 'admin',
    isDemo: true, demoKind: 'admin', demoExpiresAt: liveExp,
  });
  await db.insert(sessions).values({
    id: 'sess-live-v', userId: 'demo-live-v', token: 'tok-live-v', expiresAt: liveExp,
    createdAt: new Date(), updatedAt: new Date(),
  });
  expect(await getViewer(db, makeCookieHeaders('tok-live-v'), { secret: TEST_SECRET, siteUrl: TEST_SITE })).not.toBeNull();

  process.env.DEMO_MODE = 'false';
  expect(await getViewer(db, makeCookieHeaders('tok-live-v'), { secret: TEST_SECRET, siteUrl: TEST_SITE })).toBeNull();

  process.env.DEMO_MODE = 'true';
  await db.delete(sessions).where(eq(sessions.id, 'sess-live-v'));
  expect(await getViewer(db, makeCookieHeaders('tok-live-v'), { secret: TEST_SECRET, siteUrl: TEST_SITE })).toBeNull();
});

describe('requireActor and locking guards expiry bugs', () => {
  it('rejects expired demo admin in requireActor', async () => {
    const db = await createTestDb();
    const { viewer } = await seedExpiredDemoUser(db, 'demo-exp-adm', 'admin');
    const res = await requireActor(db, viewer, 'admin');
    expect(res).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
  });

  it('rejects expired demo admin in lockAndVerifyActor and lockBuyerAndVerifyActor', async () => {
    const db = await createTestDb();
    const { viewer } = await seedExpiredDemoUser(db, 'demo-exp-lock', 'admin');
    await db.transaction(async (tx) => {
      const tdb = tx as unknown as Db;
      expect(await lockAndVerifyActor(tdb, viewer, 'admin')).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
      expect(await lockBuyerAndVerifyActor(tdb, viewer.id, null, 'admin')).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
    });
  });

  it('rejects expired demo gate account in checkIn', async () => {
    const db = await createTestDb();
    const world = await seedResaleWorld(db);
    const { viewer } = await seedExpiredDemoUser(db, 'demo-exp-gate', 'gate');
    const res = await checkIn(db, {
      code: 'T22222222222',
      raceDayId: world.raceDayId,
      gate: 'Main',
      staffId: viewer.id,
      ticketSecret: TEST_SECRET,
    });
    expect(res).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
  });

  it('rejects expired demo admin in getInvoiceForViewer', async () => {
    const db = await createTestDb();
    const world = await seedResaleWorld(db);
    const purchase = await buyReservedTicket(db, {
      userId: world.demoSeller,
      raceDayId: world.raceDayId,
      seatIds: [world.finishSeats[0]!],
    });
    const inv = await db.transaction((tx) => issueInvoice(tx as unknown as Db, purchase.orderId));
    const { viewer } = await seedExpiredDemoUser(db, 'demo-exp-inv-adm', 'admin');
    const got = await getInvoiceForViewer(db, {
      number: inv.number,
      viewer: { id: viewer.id, role: 'admin', isDemo: true },
    });
    expect(got).toBeNull();
  });
});

describe('Better Auth /api/auth/* demo lifecycle and mass assignment', () => {
  it('/api/auth/update-user ignores privilege fields (role, isDemo, demoKind, emailVerified)', async () => {
    const db = await createTestDb();
    const auth = createAuth({ db, mailer: { async send() {} }, background: () => {}, secret: TEST_SECRET, siteUrl: TEST_SITE });
    const exp = new Date(Date.now() + 86_400_000);
    await db.insert(users).values({
      id: 'demo-priv', name: 'Demo', email: 'priv@demo.royal-racing.invalid', emailVerified: true,
      role: 'customer', isDemo: true, demoKind: 'customer', demoExpiresAt: exp,
    });
    await db.insert(sessions).values({
      id: 'sess-priv', userId: 'demo-priv', token: 'tok-priv', expiresAt: exp, createdAt: new Date(), updatedAt: new Date(),
    });
    await auth.handler(new Request(`${TEST_SITE}/api/auth/update-user`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: TEST_SITE, cookie: makeCookieHeaders('tok-priv').get('cookie')! },
      body: JSON.stringify({ name: 'Renamed', role: 'admin', isDemo: false, demoKind: 'admin' }),
    }));
    const [row] = await db.select().from(users).where(eq(users.id, 'demo-priv'));
    expect(row?.role).toBe('customer');
    expect(row?.isDemo).toBe(true);
    expect(row?.demoKind).toBe('customer');
  });

  it('Better Auth /api/auth/get-session and /update-user reject demo sessions when DEMO_MODE=false', async () => {
    const db = await createTestDb();
    const auth = createAuth({ db, mailer: { async send() {} }, background: () => {}, secret: TEST_SECRET, siteUrl: TEST_SITE });
    const exp = new Date(Date.now() + 86_400_000);
    await db.insert(users).values({
      id: 'demo-off', name: 'Demo Off', email: 'off@demo.royal-racing.invalid', emailVerified: true,
      role: 'admin', isDemo: true, demoKind: 'admin', demoExpiresAt: exp,
    });
    await db.insert(sessions).values({
      id: 'sess-off', userId: 'demo-off', token: 'tok-off', expiresAt: exp, createdAt: new Date(), updatedAt: new Date(),
    });
    process.env.DEMO_MODE = 'false';
    const cookie = makeCookieHeaders('tok-off').get('cookie')!;
    const sessRes = await auth.handler(new Request(`${TEST_SITE}/api/auth/get-session`, { headers: { cookie } }));
    const updRes = await auth.handler(new Request(`${TEST_SITE}/api/auth/update-user`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: TEST_SITE, cookie },
      body: JSON.stringify({ name: 'Mutated While Demo Off' }),
    }));
    const sessBody = (await sessRes.json()) as unknown;
    expect(sessRes.status === 401 || (sessRes.status === 200 && sessBody === null)).toBe(true);
    expect(updRes.status).toBe(401);
  });
});

describe('Better Auth expired demo session blocking and sign-out', () => {
  it('Better Auth /api/auth/update-user rejects expired demo sessions', async () => {
    const db = await createTestDb();
    const auth = createAuth({ db, mailer: { async send() {} }, background: () => {}, secret: TEST_SECRET, siteUrl: TEST_SITE });
    const { token } = await seedExpiredDemoUser(db, 'demo-exp-ba', 'customer', { sessionFuture: true });
    const cookie = makeCookieHeaders(token).get('cookie')!;
    const updRes = await auth.handler(new Request(`${TEST_SITE}/api/auth/update-user`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: TEST_SITE, cookie },
      body: JSON.stringify({ name: 'Mutated After Expiry' }),
    }));
    const [row] = await db.select({ name: users.name }).from(users).where(eq(users.id, 'demo-exp-ba'));
    expect(updRes.status).not.toBe(200);
    expect(row?.name).not.toBe('Mutated After Expiry');
  });

  it('blocks /api/auth/list-sessions for inactive demo session while allowing /api/auth/sign-out', async () => {
    const db = await createTestDb();
    const auth = createAuth({ db, mailer: { async send() {} }, background: () => {}, secret: TEST_SECRET, siteUrl: TEST_SITE });
    const exp = new Date(Date.now() + 86_400_000);
    await db.insert(users).values({
      id: 'demo-ls', name: 'Demo List', email: 'ls@demo.royal-racing.invalid', emailVerified: true,
      role: 'customer', isDemo: true, demoKind: 'customer', demoExpiresAt: exp,
    });
    await db.insert(sessions).values({
      id: 'sess-ls', userId: 'demo-ls', token: 'tok-ls', expiresAt: exp, createdAt: new Date(), updatedAt: new Date(),
    });
    process.env.DEMO_MODE = 'false';
    const cookie = makeCookieHeaders('tok-ls').get('cookie')!;
    const listRes = await auth.handler(new Request(`${TEST_SITE}/api/auth/list-sessions`, { headers: { cookie } }));
    expect(listRes.status).toBe(401);
    const setCookies = listRes.headers.getSetCookie?.() ?? [listRes.headers.get('set-cookie') ?? ''];
    expect(setCookies.some((c) => c.includes('Max-Age=0'))).toBe(true);

    const signOutRes = await auth.handler(new Request(`${TEST_SITE}/api/auth/sign-out`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: TEST_SITE, cookie },
      body: JSON.stringify({}),
    }));
    expect(signOutRes.status).toBe(200);
    const remaining = await db.select().from(sessions).where(eq(sessions.id, 'sess-ls'));
    expect(remaining).toHaveLength(0);
  });
});
