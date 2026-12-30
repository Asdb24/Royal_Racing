import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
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
import type { Viewer } from '@/modules/identity';
import { signTicket } from '@/modules/tickets';
import { checkIn } from './check-in';
import { getGateRaceDayStats, listOpenGateRaceDays } from './queries';

const SECRET = 'gate-unit-test-secret-0123456789abcdef';

interface Fixture {
  db: Db;
  day1Id: number;
  day1Slug: string;
  day2Id: number;
  day2Slug: string;
  gateViewer: Viewer;
  adminViewer: Viewer;
  customerViewer: Viewer;
  staffGateId: string;
  staffAdminId: string;
  customerId: string;
  unverifiedId: string;
  validCode: string;
  cancelledCode: string;
  wrongDayCode: string;
  ticketValidId: number;
}

async function seedUsers(db: Db) {
  await db.insert(users).values([
    { id: 'u-gate', name: 'Gate Staff', email: 'gate@example.com', emailVerified: true, role: 'gate', locale: 'en' },
    { id: 'u-admin', name: 'Admin Staff', email: 'admin@example.com', emailVerified: true, role: 'admin', locale: 'en' },
    { id: 'u-cust', name: 'Customer', email: 'cust@example.com', emailVerified: true, role: 'customer', locale: 'en' },
    { id: 'u-unver', name: 'Unverified', email: 'unver@example.com', emailVerified: false, role: 'gate', locale: 'en' },
  ]);
}

async function seedTicket(
  db: Db,
  opts: { code: string; orderCode: string; raceDayId: number; seatId: number; standId: number; status: 'valid' | 'cancelled' },
) {
  const [order] = await db.insert(orders).values({
    code: opts.orderCode,
    userId: 'u-cust',
    raceDayId: opts.raceDayId,
    status: opts.status === 'cancelled' ? 'refunded' : 'paid',
    currency: 'JPY',
    totalMinor: 10000,
    locale: 'en',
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
    holderId: 'u-cust',
    status: opts.status,
    qrVersion: 2,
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
  const seatRows = await db.insert(seats).values([
    { standId: stand!.id, block: 1, row: 'A', number: 1 },
    { standId: stand!.id, block: 1, row: 'A', number: 2 },
    { standId: stand!.id, block: 1, row: 'A', number: 3 },
  ]).returning();
  const [day1, day2] = await db.insert(raceDays).values([
    { slug: 'tokyo-day-1', venueId: venue!.id, onDate: '2027-05-30', firstRaceAt: new Date('2027-05-30T01:00:00Z'), status: 'on_sale', dateStatus: 'confirmed', gateOpen: true },
    { slug: 'tokyo-day-2', venueId: venue!.id, onDate: '2027-06-06', firstRaceAt: new Date('2027-06-06T01:00:00Z'), status: 'closed', dateStatus: 'confirmed', gateOpen: false },
  ]).returning();
  const validTicket = await seedTicket(db, { code: 'T23456789ABC', orderCode: 'RR23456789', raceDayId: day1!.id, seatId: seatRows[0]!.id, standId: stand!.id, status: 'valid' });
  await seedTicket(db, { code: 'T3456789ABCD', orderCode: 'RR3456789A', raceDayId: day1!.id, seatId: seatRows[1]!.id, standId: stand!.id, status: 'cancelled' });
  await seedTicket(db, { code: 'T456789ABCDE', orderCode: 'RR456789AB', raceDayId: day2!.id, seatId: seatRows[2]!.id, standId: stand!.id, status: 'valid' });
  return {
    db, day1Id: day1!.id, day1Slug: day1!.slug, day2Id: day2!.id, day2Slug: day2!.slug,
    gateViewer: { id: 'u-gate', name: 'Gate Staff', email: 'gate@example.com', emailVerified: true, role: 'gate', locale: 'en' },
    adminViewer: { id: 'u-admin', name: 'Admin Staff', email: 'admin@example.com', emailVerified: true, role: 'admin', locale: 'en' },
    customerViewer: { id: 'u-cust', name: 'Customer', email: 'cust@example.com', emailVerified: true, role: 'customer', locale: 'en' },
    staffGateId: 'u-gate', staffAdminId: 'u-admin', customerId: 'u-cust', unverifiedId: 'u-unver',
    validCode: 'T23456789ABC', cancelledCode: 'T3456789ABCD', wrongDayCode: 'T456789ABCDE',
    ticketValidId: validTicket.id,
  };
}

let fx: Fixture;
beforeEach(async () => {
  fx = await setupFixture();
});

describe('checkIn auth and gate guards', () => {
  it('rejects unauthenticated, customer, unverified, and demoted staff', async () => {
    expect(await checkIn(fx.db, { code: fx.validCode, raceDayId: fx.day1Id, gate: 'Main', staffId: '' })).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
    expect(await checkIn(fx.db, { code: fx.validCode, raceDayId: fx.day1Id, gate: 'Main', staffId: 'missing' })).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
    expect(await checkIn(fx.db, { code: fx.validCode, raceDayId: fx.day1Id, gate: 'Main', staffId: fx.customerId, ticketSecret: SECRET })).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await checkIn(fx.db, { code: fx.validCode, raceDayId: fx.day1Id, gate: 'Main', staffId: fx.unverifiedId, ticketSecret: SECRET })).toEqual({ ok: false, error: 'FORBIDDEN' });
    await fx.db.update(users).set({ role: 'customer' }).where(eq(users.id, fx.staffGateId));
    expect(await checkIn(fx.db, { code: fx.validCode, raceDayId: fx.day1Id, gate: 'Main', staffId: fx.staffGateId, ticketSecret: SECRET })).toEqual({ ok: false, error: 'FORBIDDEN' });
  });

  it('rejects invalid gate name, missing day, and closed gate', async () => {
    expect(await checkIn(fx.db, { code: fx.validCode, raceDayId: fx.day1Id, gate: '   ', staffId: fx.staffGateId, ticketSecret: SECRET })).toEqual({ ok: false, error: 'INVALID_GATE' });
    expect(await checkIn(fx.db, { code: fx.validCode, raceDayId: 999999, gate: 'Main', staffId: fx.staffGateId, ticketSecret: SECRET })).toEqual({ ok: false, error: 'RACE_DAY_NOT_FOUND' });
    expect(await checkIn(fx.db, { code: fx.validCode, raceDayId: fx.day2Id, gate: 'Main', staffId: fx.staffGateId, ticketSecret: SECRET })).toEqual({ ok: false, error: 'GATE_NOT_OPEN' });
  });
});

describe('checkIn outcomes and invalid reasons', () => {
  it('admits valid signed QR once and reports ALREADY_USED with prior gate/time on second scan', async () => {
    const qr = signTicket({ code: fx.validCode, qrVersion: 2 }, SECRET);
    const first = await checkIn(fx.db, { code: qr, raceDayId: fx.day1Id, gate: 'North Gate', staffId: fx.staffGateId, ticketSecret: SECRET });
    expect(first.ok && first.value.status).toBe('ADMITTED');
    if (!first.ok || first.value.status !== 'ADMITTED') return;
    expect(first.value.deduplicated).toBe(false);
    expect(first.value.ticket.seatLabel).toBe('A1');

    const second = await checkIn(fx.db, { code: fx.validCode, raceDayId: fx.day1Id, gate: 'Gate B', staffId: fx.staffAdminId, ticketSecret: SECRET });
    expect(second.ok && second.value.status).toBe('ALREADY_USED');
    if (!second.ok || second.value.status !== 'ALREADY_USED') return;
    expect(second.value.previousGate).toBe('North Gate');
    expect(second.value.previousCheckedInAt).toBeInstanceOf(Date);
  });

  it('reports WRONG_DAY and every INVALID reason cleanly', async () => {
    const wrong = await checkIn(fx.db, { code: fx.wrongDayCode, raceDayId: fx.day1Id, gate: 'Main', staffId: fx.staffGateId, ticketSecret: SECRET });
    expect(wrong.ok && wrong.value.status).toBe('WRONG_DAY');
    const staleQr = signTicket({ code: fx.validCode, qrVersion: 1 }, SECRET);
    expect(await checkIn(fx.db, { code: staleQr, raceDayId: fx.day1Id, gate: 'Main', staffId: fx.staffGateId, ticketSecret: SECRET })).toMatchObject({ ok: true, value: { status: 'INVALID', reason: 'STALE_QR' } });
    expect(await checkIn(fx.db, { code: fx.cancelledCode, raceDayId: fx.day1Id, gate: 'Main', staffId: fx.staffGateId, ticketSecret: SECRET })).toMatchObject({ ok: true, value: { status: 'INVALID', reason: 'TICKET_CANCELLED' } });
    expect(await checkIn(fx.db, { code: 'T99999999ZZZ', raceDayId: fx.day1Id, gate: 'Main', staffId: fx.staffGateId, ticketSecret: SECRET })).toMatchObject({ ok: true, value: { status: 'INVALID', reason: 'TICKET_NOT_FOUND' } });
    expect(await checkIn(fx.db, { code: '', raceDayId: fx.day1Id, gate: 'Main', staffId: fx.staffGateId, ticketSecret: SECRET })).toMatchObject({ ok: true, value: { status: 'INVALID', reason: 'EMPTY_CODE' } });
    expect(await checkIn(fx.db, { code: 'BAD!', raceDayId: fx.day1Id, gate: 'Main', staffId: fx.staffGateId, ticketSecret: SECRET })).toMatchObject({ ok: true, value: { status: 'INVALID', reason: 'INVALID_FORMAT' } });
    expect(await checkIn(fx.db, { code: `${staleQr.slice(0, -1)}Z`, raceDayId: fx.day1Id, gate: 'Main', staffId: fx.staffGateId, ticketSecret: SECRET })).toMatchObject({ ok: true, value: { status: 'INVALID', reason: 'INVALID_SIGNATURE' } });
  });
});

describe('checkIn scanId idempotency and gate queries', () => {
  it('deduplicates identical scanId retries and blocks spoofing across staff/ticket/day', async () => {
    const first = await checkIn(fx.db, { code: fx.validCode, raceDayId: fx.day1Id, gate: 'Main', staffId: fx.staffGateId, scanId: 'scan-1', ticketSecret: SECRET });
    const retry = await checkIn(fx.db, { code: fx.validCode, raceDayId: fx.day1Id, gate: 'Main', staffId: fx.staffGateId, scanId: 'scan-1', ticketSecret: SECRET });
    expect(first.ok && first.value.status).toBe('ADMITTED');
    expect(retry.ok && retry.value.status === 'ADMITTED' && retry.value.deduplicated).toBe(true);
    expect(await fx.db.select().from(checkIns)).toHaveLength(1);

    const spoof = await checkIn(fx.db, { code: fx.validCode, raceDayId: fx.day1Id, gate: 'Gate B', staffId: fx.staffAdminId, scanId: 'scan-1', ticketSecret: SECRET });
    expect(spoof.ok && spoof.value.status).toBe('ALREADY_USED');
    expect(await fx.db.select().from(checkIns)).toHaveLength(2);
  });

  it('lists open gate race days and computes accurate stats for authorized staff', async () => {
    expect(await listOpenGateRaceDays(fx.db, fx.customerViewer)).toEqual({ ok: false, error: 'FORBIDDEN' });
    const open = await listOpenGateRaceDays(fx.db, fx.gateViewer);
    expect(open.ok).toBe(true);
    if (!open.ok) return;
    expect(open.value).toHaveLength(1);
    expect(open.value[0]).toMatchObject({ slug: fx.day1Slug, admittedCount: 0, totalTicketsCount: 1 });

    await checkIn(fx.db, { code: fx.validCode, raceDayId: fx.day1Id, gate: 'Main', staffId: fx.staffGateId, ticketSecret: SECRET });
    const stats = await getGateRaceDayStats(fx.db, fx.adminViewer, fx.day1Slug);
    expect(stats.ok && stats.value).toMatchObject({ admittedCount: 1, totalTicketsCount: 1 });
  });
});
