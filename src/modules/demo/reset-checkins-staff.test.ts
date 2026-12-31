import { eq } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vitest';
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
import { enableDemoModeForTest } from './demo-test-fixtures';
import {
  deleteDemoStaffCheckInsBatched,
  deleteExpiredDemoUsersBatched,
} from './reset-delete-users';
import { runDemoReset } from './reset';

enableDemoModeForTest();

let db: Db;
let dayId: number;
let standId: number;
let seatRealId: number;
let seatDemoId: number;

beforeEach(async () => {
  db = await createTestDb();
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo-staff-scan', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo-staff-scan',
  }).returning();
  const [stand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'main', kind: 'reserved', capacity: 4, covered: true, trackView: 'main',
  }).returning();
  const [s1, s2] = await db.insert(seats).values([
    { standId: stand!.id, block: 1, row: 'A', number: 1 },
    { standId: stand!.id, block: 1, row: 'A', number: 2 },
  ]).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-staff-scan-day', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date(Date.now() + 10 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  dayId = day!.id;
  standId = stand!.id;
  seatRealId = s1!.id;
  seatDemoId = s2!.id;
  await db.insert(users).values([
    { id: 'real-cust', name: 'Real Cust', email: 'rc@example.com', emailVerified: true, role: 'customer', isDemo: false },
    { id: 'demo-cust', name: 'Demo Cust', email: 'dc@demo.invalid', emailVerified: true, role: 'customer', isDemo: true, demoKind: 'customer', demoExpiresAt: new Date(Date.now() + 86_400_000) },
    { id: 'demo-gate-real-scan', name: 'Demo Gate Legacy', email: 'dgl@demo.invalid', emailVerified: true, role: 'gate', isDemo: true, demoKind: 'gate', demoExpiresAt: new Date(Date.now() - 60_000) },
    { id: 'demo-gate-demo-scan', name: 'Demo Gate Demo Scan', email: 'dgd@demo.invalid', emailVerified: true, role: 'gate', isDemo: true, demoKind: 'gate', demoExpiresAt: new Date(Date.now() - 60_000) },
    { id: 'demo-gate-null-only', name: 'Demo Gate Null', email: 'dgn@demo.invalid', emailVerified: true, role: 'gate', isDemo: true, demoKind: 'gate', demoExpiresAt: new Date(Date.now() - 60_000) },
  ]);
});

async function seedPaidTicket(opts: { code: string; orderCode: string; seatId: number; userId: string; isDemo: boolean }) {
  const [ord] = await db.insert(orders).values({
    code: opts.orderCode, userId: opts.userId, raceDayId: dayId, status: 'paid',
    currency: 'JPY', totalMinor: 5000, locale: 'en', isDemo: opts.isDemo,
    expiresAt: new Date(Date.now() + 86_400_000),
  }).returning();
  const [oi] = await db.insert(orderItems).values({
    orderId: ord!.id, raceDayId: dayId, seatId: opts.seatId, standId, priceMinor: 5000, currency: 'JPY',
  }).returning();
  const [ticket] = await db.insert(tickets).values({
    code: opts.code, orderId: ord!.id, orderItemId: oi!.id, raceDayId: dayId, seatId: opts.seatId, holderId: opts.userId, status: 'used',
  }).returning();
  return ticket!;
}

it('deletes expired demo staff with real-ticket check_in (sets staff_id NULL), keeps demo staff with demo-ticket check_in', async () => {
  const realTicket = await seedPaidTicket({ code: 'T23456789AB2', orderCode: 'RR2345678A', seatId: seatRealId, userId: 'real-cust', isDemo: false });
  const demoTicket = await seedPaidTicket({ code: 'T23456789AC3', orderCode: 'RR2345678B', seatId: seatDemoId, userId: 'demo-cust', isDemo: true });
  await db.insert(checkIns).values([
    { ticketId: realTicket.id, raceDayId: dayId, staffId: 'demo-gate-real-scan', gate: 'Main', result: 'admitted', reason: 'OK' },
    { ticketId: demoTicket.id, raceDayId: dayId, staffId: 'demo-gate-demo-scan', gate: 'Main', result: 'admitted', reason: 'OK' },
  ]);

  const res = await deleteExpiredDemoUsersBatched(db);
  expect(res.leaseLost).toBe(false);

  // Legacy real-ticket scan no longer pins the expired demo staff row.
  expect(await db.select().from(users).where(eq(users.id, 'demo-gate-real-scan'))).toHaveLength(0);
  const [realCi] = await db.select().from(checkIns).where(eq(checkIns.ticketId, realTicket.id));
  expect(realCi?.staffId).toBeNull();

  // demo-ticket check_in still protects the expired demo staff row from deletion.
  expect(await db.select().from(users).where(eq(users.id, 'demo-gate-demo-scan'))).toHaveLength(1);
  const [demoCi] = await db.select().from(checkIns).where(eq(checkIns.ticketId, demoTicket.id));
  expect(demoCi?.staffId).toBe('demo-gate-demo-scan');
});

it('deleteExpiredDemoUsersBatched deletes ticket_id IS NULL check_ins directly', async () => {
  await db.insert(checkIns).values({
    ticketId: null, raceDayId: dayId, staffId: 'demo-gate-null-only', gate: 'North', result: 'invalid', reason: 'bad_code',
  });

  await deleteExpiredDemoUsersBatched(db);
  expect(await db.select().from(users).where(eq(users.id, 'demo-gate-null-only'))).toHaveLength(0);
  expect(await db.select().from(checkIns)).toHaveLength(0);
});

it('deleteDemoStaffCheckInsBatched and runDemoReset clean invalid check_ins cleanly', async () => {
  await db.insert(checkIns).values({
    ticketId: null, raceDayId: dayId, staffId: 'demo-gate-null-only', gate: 'North', result: 'invalid', reason: 'bad_code',
  });
  const res = await deleteDemoStaffCheckInsBatched(db);
  expect(res).toEqual({ deletedCheckIns: 1, leaseLost: false });
  expect(await db.select().from(checkIns)).toHaveLength(0);

  const resetRes = await runDemoReset(db, { demoMode: true, dataDir: null });
  expect(resetRes.ok).toBe(true);
});
