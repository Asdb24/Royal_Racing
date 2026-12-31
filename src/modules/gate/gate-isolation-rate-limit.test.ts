import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import {
  checkIns,
  orderItems,
  orders,
  raceDays,
  rateLimits,
  seats,
  stands,
  tickets,
  users,
  venues,
} from '@/db/schema';
import { createTestDb } from '@/db/testing';
import type { Viewer } from '@/modules/identity';
import { signTicket } from '@/modules/tickets';
import { checkIn } from './check-in';
import { enableDemoModeForTest } from '@/modules/demo/demo-test-fixtures';
import { getGateRaceDayStats, listOpenGateRaceDays } from './queries';
import {
  GATE_CHECK_IN_MAX_SCANS,
  GATE_CHECK_IN_WINDOW_MS,
  consumeGateCheckInQuota,
} from './rate-limit';

const SECRET = 'gate-isolation-test-secret-0123456789';
const SITE_URL = 'http://localhost:3220';

const checkInActionMock = vi.fn();
vi.mock('@/app/[locale]/gate/_actions/check-in-actions', () => ({
  checkInTicketAction: (...args: unknown[]) => checkInActionMock(...args),
}));

interface Fixture {
  db: Db;
  day1Id: number;
  day1Slug: string;
  day2Id: number;
  realGate: Viewer;
  demoGate: Viewer;
  demoValidId: number;
  demoValidCode: string;
  demoCancelledId: number;
  demoCancelledCode: string;
  realValidId: number;
  realValidCode: string;
  realUsedCode: string;
  demoUsedCode: string;
}

async function seedUsers(db: Db) {
  const exp = new Date(Date.now() + 86_400_000);
  await db.insert(users).values([
    { id: 'u-real-gate', name: 'Real Gate', email: 'real-gate@example.com', emailVerified: true, role: 'gate', locale: 'en', isDemo: false },
    { id: 'u-real-gate-2', name: 'Real Gate 2', email: 'real-gate-2@example.com', emailVerified: true, role: 'gate', locale: 'en', isDemo: false },
    { id: 'u-real-cust', name: 'Real Cust', email: 'real-cust@example.com', emailVerified: true, role: 'customer', locale: 'en', isDemo: false },
    { id: 'u-demo-gate', name: 'Demo Gate', email: 'demo-gate@demo.invalid', emailVerified: true, role: 'gate', locale: 'en', isDemo: true, demoKind: 'gate', demoExpiresAt: exp },
    { id: 'u-demo-cust', name: 'Demo Cust', email: 'demo-cust@demo.invalid', emailVerified: true, role: 'customer', locale: 'en', isDemo: true, demoKind: 'customer', demoExpiresAt: exp },
  ]);
}

async function seedTicket(
  db: Db,
  opts: {
    code: string;
    orderCode: string;
    raceDayId: number;
    seatId: number;
    standId: number;
    isDemo: boolean;
    status: 'valid' | 'used' | 'cancelled';
  },
) {
  const ownerId = opts.isDemo ? 'u-demo-cust' : 'u-real-cust';
  const [order] = await db.insert(orders).values({
    code: opts.orderCode,
    userId: ownerId,
    raceDayId: opts.raceDayId,
    status: opts.status === 'cancelled' ? 'refunded' : 'paid',
    currency: 'JPY',
    totalMinor: 10000,
    locale: 'en',
    isDemo: opts.isDemo,
    expiresAt: new Date('2027-05-01T00:00:00Z'),
  }).returning();
  const [item] = await db.insert(orderItems).values({
    orderId: order!.id,
    raceDayId: opts.raceDayId,
    seatId: opts.seatId,
    standId: opts.standId,
    priceMinor: 10000,
    currency: 'JPY',
  }).returning();
  const [ticket] = await db.insert(tickets).values({
    code: opts.code,
    orderId: order!.id,
    orderItemId: item!.id,
    raceDayId: opts.raceDayId,
    seatId: opts.seatId,
    holderId: ownerId,
    status: opts.status,
    qrVersion: 2,
    usedAt: opts.status === 'used' ? new Date('2027-05-30T02:00:00Z') : null,
    cancelledAt: opts.status === 'cancelled' ? new Date('2027-04-01T00:00:00Z') : null,
  }).returning();
  return ticket!;
}

async function setupFixture(): Promise<Fixture> {
  const db = await createTestDb();
  await seedUsers(db);
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo Racecourse', nameJa: '東京競馬場', country: 'JP',
    region: 'Kanto', timezone: 'Asia/Tokyo', lat: 35.66, lng: 139.48,
    surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://example.com/tokyo',
  }).returning();
  const [stand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish line',
  }).returning();
  const seatRows = await db.insert(seats).values([1, 2, 3, 4, 5].map((number) => ({
    standId: stand!.id, block: 1, row: 'A', number,
  }))).returning();
  const [day1, day2] = await db.insert(raceDays).values([
    { slug: 'tokyo-day-1', venueId: venue!.id, onDate: '2027-05-30', firstRaceAt: new Date('2027-05-30T01:00:00Z'), status: 'on_sale', dateStatus: 'confirmed', gateOpen: true },
    { slug: 'tokyo-day-2', venueId: venue!.id, onDate: '2027-06-06', firstRaceAt: new Date('2027-06-06T01:00:00Z'), status: 'on_sale', dateStatus: 'confirmed', gateOpen: true },
  ]).returning();

  const demoValid = await seedTicket(db, { code: 'T23456789AB2', orderCode: 'RR2345678A', raceDayId: day1!.id, seatId: seatRows[0]!.id, standId: stand!.id, isDemo: true, status: 'valid' });
  const demoCancelled = await seedTicket(db, { code: 'T3456789ABC3', orderCode: 'RR3456789B', raceDayId: day1!.id, seatId: seatRows[1]!.id, standId: stand!.id, isDemo: true, status: 'cancelled' });
  const realValid = await seedTicket(db, { code: 'T456789ABCD4', orderCode: 'RR456789AC', raceDayId: day1!.id, seatId: seatRows[2]!.id, standId: stand!.id, isDemo: false, status: 'valid' });
  const realUsed = await seedTicket(db, { code: 'T56789ABCDE5', orderCode: 'RR56789ABD', raceDayId: day1!.id, seatId: seatRows[3]!.id, standId: stand!.id, isDemo: false, status: 'used' });
  const demoUsed = await seedTicket(db, { code: 'T6789ABCDEF6', orderCode: 'RR6789ABCE', raceDayId: day1!.id, seatId: seatRows[4]!.id, standId: stand!.id, isDemo: true, status: 'used' });

  return {
    db,
    day1Id: day1!.id,
    day1Slug: day1!.slug,
    day2Id: day2!.id,
    realGate: { id: 'u-real-gate', name: 'Real Gate', email: 'real-gate@example.com', emailVerified: true, role: 'gate', locale: 'en', isDemo: false },
    demoGate: { id: 'u-demo-gate', name: 'Demo Gate', email: 'demo-gate@demo.invalid', emailVerified: true, role: 'gate', locale: 'en', isDemo: true, demoKind: 'gate' },
    demoValidId: demoValid.id,
    demoValidCode: demoValid.code,
    demoCancelledId: demoCancelled.id,
    demoCancelledCode: demoCancelled.code,
    realValidId: realValid.id,
    realValidCode: realValid.code,
    realUsedCode: realUsed.code,
    demoUsedCode: demoUsed.code,
  };
}

let fx: Fixture;
enableDemoModeForTest();

beforeEach(async () => {
  fx = await setupFixture();
  checkInActionMock.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('returns INVALID DEMO_TICKET whenever real staff scans any demo ticket state', async () => {
  const validQr = signTicket({ code: fx.demoValidCode, qrVersion: 2 }, SECRET);
  const staleQr = signTicket({ code: fx.demoValidCode, qrVersion: 1 }, SECRET);
  const codes = [fx.demoValidCode, validQr, staleQr, fx.demoCancelledCode];

  for (const code of codes) {
    const res = await checkIn(fx.db, {
      code, raceDayId: fx.day1Id, gate: 'Main', staffId: 'u-real-gate', ticketSecret: SECRET,
    });
    expect(res).toEqual({ ok: true, value: { status: 'INVALID', reason: 'DEMO_TICKET' } });
  }

  const [afterValid] = await fx.db.select().from(tickets).where(eq(tickets.id, fx.demoValidId));
  const [afterCancelled] = await fx.db.select().from(tickets).where(eq(tickets.id, fx.demoCancelledId));
  expect(afterValid?.status).toBe('valid');
  expect(afterCancelled?.status).toBe('cancelled');
});

it('deduplicates repeated DEMO_TICKET scans by same place and inserts separately for other staff, gate, or day', async () => {
  const first = await checkIn(fx.db, {
    code: fx.demoValidCode, raceDayId: fx.day1Id, gate: 'Main', staffId: 'u-real-gate', scanId: 'scan-demo-1', ticketSecret: SECRET,
  });
  const repeat = await checkIn(fx.db, {
    code: fx.demoValidCode, raceDayId: fx.day1Id, gate: 'Main', staffId: 'u-real-gate', scanId: 'scan-demo-1', ticketSecret: SECRET,
  });
  expect(first).toEqual({ ok: true, value: { status: 'INVALID', reason: 'DEMO_TICKET' } });
  expect(repeat).toEqual({ ok: true, value: { status: 'INVALID', reason: 'DEMO_TICKET' } });
  expect(await fx.db.select().from(checkIns)).toHaveLength(1);

  await checkIn(fx.db, {
    code: fx.demoValidCode, raceDayId: fx.day1Id, gate: 'Main', staffId: 'u-real-gate-2', scanId: 'scan-demo-1', ticketSecret: SECRET,
  });
  await checkIn(fx.db, {
    code: fx.demoValidCode, raceDayId: fx.day1Id, gate: 'Gate B', staffId: 'u-real-gate', scanId: 'scan-demo-1', ticketSecret: SECRET,
  });
  await checkIn(fx.db, {
    code: fx.demoValidCode, raceDayId: fx.day2Id, gate: 'Main', staffId: 'u-real-gate', scanId: 'scan-demo-1', ticketSecret: SECRET,
  });
  expect(await fx.db.select().from(checkIns)).toHaveLength(4);
});

it('rejects demo staff scanning a real ticket with REAL_TICKET_FORBIDDEN and leaves ticket valid', async () => {
  const res = await checkIn(fx.db, {
    code: fx.realValidCode, raceDayId: fx.day1Id, gate: 'Main', staffId: 'u-demo-gate', ticketSecret: SECRET,
  });
  expect(res).toEqual({ ok: false, error: 'REAL_TICKET_FORBIDDEN' });
  const [ticket] = await fx.db.select().from(tickets).where(eq(tickets.id, fx.realValidId));
  expect(ticket?.status).toBe('valid');
  expect(await fx.db.select().from(checkIns)).toHaveLength(0);
});

it('counts only tickets matching actor is_demo in listOpenGateRaceDays and getGateRaceDayStats', async () => {
  const realDays = await listOpenGateRaceDays(fx.db, fx.realGate);
  const demoDays = await listOpenGateRaceDays(fx.db, fx.demoGate);
  expect(realDays.ok && realDays.value.find((d) => d.id === fx.day1Id)).toMatchObject({
    admittedCount: 1, totalTicketsCount: 2,
  });
  expect(demoDays.ok && demoDays.value.find((d) => d.id === fx.day1Id)).toMatchObject({
    admittedCount: 1, totalTicketsCount: 2,
  });

  const realStats = await getGateRaceDayStats(fx.db, fx.realGate, fx.day1Slug);
  const demoStats = await getGateRaceDayStats(fx.db, fx.demoGate, fx.day1Slug);
  expect(realStats.ok && realStats.value).toMatchObject({ admittedCount: 1, totalTicketsCount: 2 });
  expect(demoStats.ok && demoStats.value).toMatchObject({ admittedCount: 1, totalTicketsCount: 2 });
});

it('enforces gate check-in quota defaults and rejects scans beyond custom limit without logging', async () => {
  expect(GATE_CHECK_IN_WINDOW_MS).toBe(10 * 60_000);
  expect(GATE_CHECK_IN_MAX_SCANS).toBe(6000);

  const staffHash = crypto.createHash('sha256').update('u-real-gate').digest('hex');
  await fx.db.insert(rateLimits).values({
    id: 'rl-gate-seed',
    key: `gate-rl:${staffHash}`,
    count: 5999,
    lastRequest: Date.now(),
  });
  expect((await consumeGateCheckInQuota(fx.db, 'u-real-gate')).allowed).toBe(true);

  await fx.db.update(rateLimits).set({ count: 6000 }).where(eq(rateLimits.id, 'rl-gate-seed'));
  expect((await consumeGateCheckInQuota(fx.db, 'u-real-gate')).allowed).toBe(false);

  await fx.db.delete(rateLimits).where(eq(rateLimits.id, 'rl-gate-seed'));
  const rateLimit = { max: 3, windowMs: 60_000 };
  for (let i = 0; i < 3; i += 1) {
    const allowed = await checkIn(fx.db, {
      code: fx.realValidCode, raceDayId: fx.day1Id, gate: 'Main', staffId: 'u-real-gate', ticketSecret: SECRET, rateLimit,
    });
    expect(allowed.ok).toBe(true);
  }
  const blocked = await checkIn(fx.db, {
    code: fx.realValidCode, raceDayId: fx.day1Id, gate: 'Main', staffId: 'u-real-gate', ticketSecret: SECRET, rateLimit,
  });
  expect(blocked).toMatchObject({ ok: false, error: 'RATE_LIMITED' });
  expect(!blocked.ok && blocked.error === 'RATE_LIMITED' && blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  expect(await fx.db.select().from(checkIns)).toHaveLength(3);
});

it('contains DEMO_TICKET and RATE_LIMITED messages in en, ja, and vi gate catalogues', () => {
  for (const locale of ['en', 'ja', 'vi'] as const) {
    const raw = fs.readFileSync(path.resolve(process.cwd(), `messages/${locale}/gate.json`), 'utf8');
    const json = JSON.parse(raw) as {
      gate: { result: { invalid: { reasons: Record<string, string> }; authError: Record<string, string> } };
    };
    expect(json.gate.result.invalid.reasons.DEMO_TICKET?.trim().length).toBeGreaterThan(0);
    expect(json.gate.result.authError.RATE_LIMITED?.trim().length).toBeGreaterThan(0);
  }
});

it('returns HTTP 429 with Retry-After from POST /api/gate/check-in when rate limited', async () => {
  vi.stubEnv('SITE_URL', SITE_URL);
  checkInActionMock.mockResolvedValue({
    status: 'error', outcome: null, authError: 'RATE_LIMITED', retryAfterSeconds: 42, stats: null,
    nextScanId: 'next-1', lastSubmittedCode: 'T1', lastScanId: 's-1', seq: 1,
  });
  const routePath = '@/app/api/gate/check-in/route';
  const { POST } = (await import(/* @vite-ignore */ routePath)) as {
    POST: (req: Request) => Promise<Response>;
  };
  const res = await POST(new Request(`${SITE_URL}/api/gate/check-in`, {
    method: 'POST',
    headers: { origin: SITE_URL, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ raceDayId: '1', slug: 'tokyo', gate: 'Main', code: 'T1', scanId: 's-1' }).toString(),
  }));
  expect(res.status).toBe(429);
  expect(res.headers.get('retry-after')).toBe('42');
  expect(await res.json()).toMatchObject({ status: 'error', authError: 'RATE_LIMITED', retryAfterSeconds: 42 });
});

it('parses HTTP 429 cleanly in sendCheckIn without throwing', async () => {
  const payload = {
    status: 'error', outcome: null, authError: 'RATE_LIMITED', stats: null,
    nextScanId: 'next-2', lastSubmittedCode: 'T1', lastScanId: 's-2', seq: 2,
  };
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(payload), { status: 429 }));
  const requestPath = '@/ui/gate/check-in-request';
  const { sendCheckIn } = (await import(/* @vite-ignore */ requestPath)) as {
    sendCheckIn: (
      input: { raceDayId: number; slug: string; gate: string; code: string; scanId: string; locale: string },
      controller: AbortController,
    ) => Promise<unknown>;
  };
  const result = await sendCheckIn(
    { raceDayId: 1, slug: 'tokyo', gate: 'Main', code: 'T1', scanId: 's-2', locale: 'en' },
    new AbortController(),
  );
  expect(result).toEqual(payload);
});
