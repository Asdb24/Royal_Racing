import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import {
  checkIns,
  orderItems,
  orders,
  raceDays,
  seats,
  stands,
  tickets,
  users,
  venues,
} from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { checkIn } from './check-in';
import {
  GATE_CHECK_IN_MAX_SCANS,
  GATE_CHECK_IN_WINDOW_MS,
  consumeGateCheckInQuota,
} from './rate-limit';

const SECRET = 'gate-replay-test-secret-0123456789abcdef';

let db: Db;
let openDayId: number;
let closedDayId: number;
let realValidCode: string;
let realValidId: number;

beforeEach(async () => {
  vi.stubEnv('DEMO_MODE', 'true');
  db = await createTestDb();
  const exp = new Date(Date.now() + 86_400_000);
  await db.insert(users).values([
    { id: 'u-real-gate', name: 'Real Gate', email: 'real-gate@example.com', emailVerified: true, role: 'gate', locale: 'en', isDemo: false },
    { id: 'u-demo-gate', name: 'Demo Gate', email: 'demo-gate@demo.invalid', emailVerified: true, role: 'gate', locale: 'en', isDemo: true, demoKind: 'gate', demoExpiresAt: exp },
    { id: 'u-real-cust', name: 'Real Cust', email: 'real-cust@example.com', emailVerified: true, role: 'customer', locale: 'en', isDemo: false },
  ]);
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo', nameJa: '東京競馬場', country: 'JP',
    region: 'Kanto', timezone: 'Asia/Tokyo', lat: 35.66, lng: 139.48,
    surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://jra.jp/tokyo',
  }).returning();
  const [stand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'main', kind: 'reserved', capacity: 4, covered: true, trackView: 'main',
  }).returning();
  const [seat] = await db.insert(seats).values({
    standId: stand!.id, block: 1, row: 'A', number: 1,
  }).returning();
  const [openDay, closedDay] = await db.insert(raceDays).values([
    { slug: 'tokyo-open', venueId: venue!.id, onDate: '2027-05-30', firstRaceAt: new Date('2027-05-30T01:00:00Z'), status: 'on_sale', dateStatus: 'confirmed', gateOpen: true },
    { slug: 'tokyo-closed', venueId: venue!.id, onDate: '2027-06-06', firstRaceAt: new Date('2027-06-06T01:00:00Z'), status: 'on_sale', dateStatus: 'confirmed', gateOpen: false },
  ]).returning();
  openDayId = openDay!.id;
  closedDayId = closedDay!.id;

  const [order] = await db.insert(orders).values({
    code: 'RR2345678X', userId: 'u-real-cust', raceDayId: openDayId, status: 'paid',
    currency: 'JPY', totalMinor: 5000, locale: 'en', isDemo: false, expiresAt: new Date('2027-05-01T00:00:00Z'),
  }).returning();
  const [item] = await db.insert(orderItems).values({
    orderId: order!.id, raceDayId: openDayId, seatId: seat!.id, standId: stand!.id, priceMinor: 5000, currency: 'JPY',
  }).returning();
  const [ticket] = await db.insert(tickets).values({
    code: 'T23456789XY2', orderId: order!.id, orderItemId: item!.id, raceDayId: openDayId, seatId: seat!.id, holderId: 'u-real-cust', status: 'valid', qrVersion: 1,
  }).returning();
  realValidCode = ticket!.code;
  realValidId = ticket!.id;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('replay recorded scan before consuming rate limit quota', () => {
  it('replays ADMITTED for the same scanId and staff even when quota is exhausted', async () => {
    const first = await checkIn(db, {
      code: realValidCode, raceDayId: openDayId, gate: 'Main', staffId: 'u-real-gate',
      scanId: 'scan-lost-p2-1', ticketSecret: SECRET, rateLimit: { max: 1, windowMs: 60_000 },
    });
    expect(first.ok && first.value.status === 'ADMITTED').toBe(true);

    const replay = await checkIn(db, {
      code: realValidCode, raceDayId: openDayId, gate: 'Main', staffId: 'u-real-gate',
      scanId: 'scan-lost-p2-1', ticketSecret: SECRET, rateLimit: { max: 1, windowMs: 60_000 },
    });
    expect(replay).toMatchObject({
      ok: true,
      value: { status: 'ADMITTED', deduplicated: true },
    });

    const newScan = await checkIn(db, {
      code: realValidCode, raceDayId: openDayId, gate: 'Main', staffId: 'u-real-gate',
      scanId: 'scan-fresh-p2-1', ticketSecret: SECRET, rateLimit: { max: 1, windowMs: 60_000 },
    });
    expect(newScan).toMatchObject({ ok: false, error: 'RATE_LIMITED' });
    if (!newScan.ok && newScan.error === 'RATE_LIMITED') {
      expect(newScan.retryAfterSeconds).toBeGreaterThanOrEqual(1);
      expect(newScan.retryAfterSeconds).toBeLessThanOrEqual(60);
    }
    expect(await db.select().from(checkIns)).toHaveLength(1);
  });

  it('counts every try of an unknown code, even with the same scan id', async () => {
    const guess = () => checkIn(db, {
      code: 'T99999999XX9', raceDayId: openDayId, gate: 'Main', staffId: 'u-real-gate',
      scanId: 'scan-guess-1', ticketSecret: SECRET, rateLimit: { max: 1, windowMs: 60_000 },
    });
    expect(await guess()).toMatchObject({ ok: true, value: { status: 'INVALID' } });
    expect(await guess()).toMatchObject({ ok: false, error: 'RATE_LIMITED' });
  });
});

describe('raised 6000/10m threshold and retryAfterSeconds', () => {
  it('sets GATE_CHECK_IN_MAX_SCANS to 6000 per 10 minutes and returns retryAfterSeconds', async () => {
    expect(GATE_CHECK_IN_WINDOW_MS).toBe(10 * 60_000);
    expect(GATE_CHECK_IN_MAX_SCANS).toBe(6000);

    const first = await consumeGateCheckInQuota(db, 'u-real-gate', { max: 1, windowMs: 120_000 });
    expect(first).toMatchObject({ allowed: true });
    const blocked = await consumeGateCheckInQuota(db, 'u-real-gate', { max: 1, windowMs: 120_000 });
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(120);
  });
});

describe('check RACE_DAY_NOT_FOUND and GATE_NOT_OPEN before REAL_TICKET_FORBIDDEN', () => {
  it('does not leak real ticket existence when race day is missing or gate is closed', async () => {
    expect(await checkIn(db, {
      code: realValidCode, raceDayId: 999999, gate: 'Main', staffId: 'u-demo-gate', ticketSecret: SECRET,
    })).toEqual({ ok: false, error: 'RACE_DAY_NOT_FOUND' });

    expect(await checkIn(db, {
      code: realValidCode, raceDayId: closedDayId, gate: 'Main', staffId: 'u-demo-gate', ticketSecret: SECRET,
    })).toEqual({ ok: false, error: 'GATE_NOT_OPEN' });

    expect(await checkIn(db, {
      code: realValidCode, raceDayId: openDayId, gate: 'Main', staffId: 'u-demo-gate', ticketSecret: SECRET,
    })).toEqual({ ok: false, error: 'REAL_TICKET_FORBIDDEN' });

    const [ticket] = await db.select().from(tickets).where(eq(tickets.id, realValidId));
    expect(ticket?.status).toBe('valid');
    expect(await db.select().from(checkIns)).toHaveLength(0);
  });
});
