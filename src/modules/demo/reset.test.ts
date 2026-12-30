import { eq, sql } from 'drizzle-orm';
import { expect, it } from 'vitest';
import type { Db } from '@/db/client';
import {
  invoiceCounters,
  invoices,
  orders,
  outbox,
  payments,
  raceDays,
  raceDayStands,
  seatClaims,
  seats,
  settings,
  stands,
  tickets,
  users,
  venues,
} from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { listAudit, recordAudit } from '@/modules/admin';
import { holdSeats } from '@/modules/booking';
import { settlePayment } from '@/modules/payments';
import { runDemoReset } from './index';

async function seedVenueAndSeats(db: Db) {
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [stand] = await db.insert(stands).values({ venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish' }).returning();
  const seatRows = await db.insert(seats).values([1, 2, 3, 4].map((number) => ({ standId: stand!.id, block: 1, row: 'A', number, type: 'standard' as const }))).returning();
  const [day] = await db.insert(raceDays).values({ slug: 'tokyo-2027-05-30', venueId: venue!.id, onDate: '2027-05-30', firstRaceAt: new Date(Date.now() + 10 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed' }).returning();
  const [cleanDay] = await db.insert(raceDays).values({ slug: 'tokyo-2027-06-06', venueId: venue!.id, onDate: '2027-06-06', firstRaceAt: new Date(Date.now() + 17 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed' }).returning();
  await db.insert(raceDayStands).values([
    { raceDayId: day!.id, standId: stand!.id, venueId: venue!.id, priceMinor: 99999, currency: 'JPY' },
    { raceDayId: cleanDay!.id, standId: stand!.id, venueId: venue!.id, priceMinor: 99999, currency: 'JPY' },
  ]);
  return { dayId: day!.id, cleanDayId: cleanDay!.id, seatRows };
}

async function seedResetUsers(db: Db) {
  const dayMs = 86_400_000;
  await db.insert(users).values([
    { id: 'demo-cust-paid', name: 'Demo Paid', email: 'paid@demo.invalid', emailVerified: true, isDemo: true, demoKind: 'customer', demoExpiresAt: new Date(Date.now() - 1000) },
    { id: 'demo-cust-active', name: 'Demo Active', email: 'active@demo.invalid', emailVerified: true, isDemo: true, demoKind: 'customer', demoExpiresAt: new Date(Date.now() + dayMs) },
    { id: 'real-cust-old', name: 'Old Real', email: 'old@example.com', emailVerified: true, role: 'customer', createdAt: new Date(Date.now() - 31 * dayMs) },
    { id: 'real-cust-new', name: 'New Real', email: 'new@example.com', emailVerified: true, role: 'customer', createdAt: new Date(Date.now() - 2 * dayMs) },
    { id: 'real-admin-old', name: 'Old Admin', email: 'admin@example.com', emailVerified: true, role: 'admin', createdAt: new Date(Date.now() - 90 * dayMs) },
  ]);
}

async function seedResetWorld() {
  const db = await createTestDb();
  const { dayId, cleanDayId, seatRows } = await seedVenueAndSeats(db);
  await seedResetUsers(db);

  const hDemo = await holdSeats(db, { userId: 'demo-cust-paid', raceDayId: dayId, seatIds: [seatRows[0]!.id], locale: 'en' });
  if (!hDemo.ok) throw new Error('demo hold failed');
  await db.insert(payments).values({ orderId: hDemo.value.orderId, gateway: 'simulator', gatewayRef: 'sim-demo', amountMinor: 99999, currency: 'JPY', status: 'open' });
  await settlePayment(db, { gateway: 'simulator', eventId: 'ev-demo', gatewayRef: 'sim-demo', type: 'succeeded', amountMinor: 99999, currency: 'JPY', chargeRef: 'ch-demo', paidAt: new Date() });

  const hActive = await holdSeats(db, { userId: 'demo-cust-active', raceDayId: dayId, seatIds: [seatRows[1]!.id], locale: 'en' });
  if (!hActive.ok) throw new Error('active hold failed');
  await db.insert(payments).values({ orderId: hActive.value.orderId, gateway: 'simulator', gatewayRef: 'sim-active', amountMinor: 99999, currency: 'JPY', status: 'open' });

  const hOld = await holdSeats(db, { userId: 'real-cust-old', raceDayId: dayId, seatIds: [seatRows[2]!.id], locale: 'en' });
  if (!hOld.ok) throw new Error('old hold failed');
  const [oldPay] = await db.insert(payments).values({ orderId: hOld.value.orderId, gateway: 'simulator', gatewayRef: 'sim-old-real', amountMinor: 99999, currency: 'JPY', status: 'open' }).returning();
  return { db, dayId, cleanDayId, activeOrderId: hActive.value.orderId, oldRealOrderId: hOld.value.orderId, oldRealPaymentId: oldPay!.id, seatRows };
}

it('deletes demo orders, expired demo users, and 30d real customers; protects active checkout and resets baseline', async () => {
  const { db, dayId, cleanDayId, activeOrderId, oldRealOrderId, oldRealPaymentId } = await seedResetWorld();
  await db.update(raceDays).set({ status: 'closed', gateOpen: true }).where(eq(raceDays.id, dayId));
  await db.update(raceDays).set({ status: 'closed', gateOpen: true }).where(eq(raceDays.id, cleanDayId));
  await db.execute(sql`INSERT INTO settings (key, value, version) VALUES ('hold_minutes', '42'::jsonb, 3) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, version = EXCLUDED.version`);

  const res = await runDemoReset(db, { demoMode: true, dataDir: null });
  expect(res.ok).toBe(true);
  if (!res.ok) return;
  expect(res.value).toMatchObject({ deletedOrders: 1, skippedActiveCheckouts: 1, deletedExpiredDemoUsers: 1, deletedStaleRealUsers: 1, invoiceCounterReset: true });
  expect((await db.select().from(payments).where(eq(payments.orderId, oldRealOrderId)))[0]?.status).toBe('expired');

  const remainingOrders = await db.select().from(orders);
  expect(remainingOrders.some((o) => o.id === activeOrderId)).toBe(true);
  expect(remainingOrders.every((o) => !o.isDemo || o.id === activeOrderId)).toBe(true);
  expect(await db.select().from(tickets)).toHaveLength(0);
  expect(await db.select().from(invoices)).toHaveLength(0);
  expect(await db.select().from(invoiceCounters)).toHaveLength(0);
  // Demo outbox is deleted while stale real customer deletion enqueues expire_payment via trigger (NR-5).
  expect((await db.select().from(outbox)).map((j) => j.dedupeKey)).toEqual([`expire_payment:${oldRealPaymentId}`]);
  expect((await db.select().from(users)).map((u) => u.id).sort()).toEqual(['demo-cust-active', 'real-admin-old', 'real-cust-new']);
  // dayId has active/real orders so it is protected (NR-2); cleanDayId is restored to baseline.
  expect((await db.select().from(raceDays).where(eq(raceDays.id, dayId)))[0]).toMatchObject({ status: 'closed', gateOpen: true });
  expect((await db.select().from(raceDays).where(eq(raceDays.id, cleanDayId)))[0]).toMatchObject({ status: 'on_sale', gateOpen: false });
  expect((await db.select().from(raceDayStands).where(eq(raceDayStands.raceDayId, cleanDayId)))[0]?.priceMinor).toBe(30000);
  expect((await db.select().from(raceDayStands).where(eq(raceDayStands.raceDayId, dayId)))[0]?.priceMinor).toBe(99999);
  expect((await db.select().from(settings).where(eq(settings.key, 'hold_minutes')))[0]?.value).toBe(10);
});

it('does NOT reset invoice_counters when a real invoice still exists', async () => {
  const { db, dayId, seatRows } = await seedResetWorld();
  const hReal = await holdSeats(db, { userId: 'real-cust-new', raceDayId: dayId, seatIds: [seatRows[3]!.id], locale: 'en' });
  if (!hReal.ok) throw new Error('real hold failed');
  await db.insert(payments).values({ orderId: hReal.value.orderId, gateway: 'simulator', gatewayRef: 'sim-real', amountMinor: 99999, currency: 'JPY', status: 'open' });
  await settlePayment(db, { gateway: 'simulator', eventId: 'ev-real', gatewayRef: 'sim-real', type: 'succeeded', amountMinor: 99999, currency: 'JPY', chargeRef: 'ch-real', paidAt: new Date() });

  const res = await runDemoReset(db, { demoMode: true, dataDir: null });
  expect(res.ok).toBe(true);
  if (!res.ok) return;
  expect(res.value.invoiceCounterReset).toBe(false);
  expect(await db.select().from(invoices)).toHaveLength(1);
  expect((await db.select().from(invoiceCounters))[0]?.last).toBeGreaterThanOrEqual(2);
  expect(await db.select().from(seatClaims)).toHaveLength(2);
});

it('protects unexpired pending demo orders even before a payment row exists', async () => {
  const { db, dayId, seatRows } = await seedResetWorld();
  await db.insert(users).values({
    id: 'demo-mid-form', name: 'Mid Form', email: 'mid@demo.invalid', emailVerified: true,
    isDemo: true, demoKind: 'customer', demoExpiresAt: new Date(Date.now() + 86_400_000),
  });
  const hMid = await holdSeats(db, { userId: 'demo-mid-form', raceDayId: dayId, seatIds: [seatRows[3]!.id], locale: 'en' });
  if (!hMid.ok) throw new Error('mid-form hold failed');

  const res = await runDemoReset(db, { demoMode: true, dataDir: null });
  expect(res.ok).toBe(true);
  if (!res.ok) return;
  expect(res.value.skippedActiveCheckouts).toBe(2);
  expect(await db.select().from(orders).where(eq(orders.id, hMid.value.orderId))).toHaveLength(1);
});

it('locks out concurrent runs and recovers cleanly after a mid-run crash', async () => {
  const { db } = await seedResetWorld();
  await db.execute(sql`INSERT INTO settings (key, value, version) VALUES ('demo_reset_lock', jsonb_build_object('runId', 'other', 'lockedUntil', (clock_timestamp() + interval '5 minutes')::text), 1)`);
  expect(await runDemoReset(db, { demoMode: true, dataDir: null })).toEqual({ ok: false, error: 'ALREADY_RUNNING' });

  await db.execute(sql`UPDATE settings SET value = jsonb_build_object('runId', 'stale', 'lockedUntil', (clock_timestamp() - interval '1 minute')::text) WHERE key = 'demo_reset_lock'`);
  await expect(runDemoReset(db, { demoMode: true, dataDir: null, hooks: { onStep: async (s) => { if (s === 'after_protect_active') throw new Error('simulated crash'); } } })).rejects.toThrow('simulated crash');

  const retry = await runDemoReset(db, { demoMode: true, dataDir: null });
  expect(retry.ok).toBe(true);
  if (!retry.ok) return;
  expect(retry.value.deletedOrders).toBe(1);
});

it('deletes expired demo users across all three roles while keeping audit logs readable', async () => {
  const db = await createTestDb();
  const dayMs = 86_400_000;
  const expired = new Date(Date.now() - 60_000);
  const live = new Date(Date.now() + dayMs);

  await db.insert(users).values([
    { id: 'real-admin', name: 'Real Admin', email: 'real-admin@example.com', emailVerified: true, role: 'admin', isDemo: false },
    { id: 'demo-cust-exp', name: 'Demo Cust Exp', email: 'c-exp@demo.invalid', emailVerified: true, role: 'customer', isDemo: true, demoKind: 'customer', demoExpiresAt: expired },
    { id: 'demo-gate-exp', name: 'Demo Gate Exp', email: 'g-exp@demo.invalid', emailVerified: true, role: 'gate', isDemo: true, demoKind: 'gate', demoExpiresAt: expired },
    { id: 'demo-admin-exp', name: 'Demo Admin Exp', email: 'a-exp@demo.invalid', emailVerified: true, role: 'admin', isDemo: true, demoKind: 'admin', demoExpiresAt: expired },
    { id: 'demo-gate-live', name: 'Demo Gate Live', email: 'g-live@demo.invalid', emailVerified: true, role: 'gate', isDemo: true, demoKind: 'gate', demoExpiresAt: live },
    { id: 'demo-admin-live', name: 'Demo Admin Live', email: 'a-live@demo.invalid', emailVerified: true, role: 'admin', isDemo: true, demoKind: 'admin', demoExpiresAt: live },
  ]);

  await recordAudit(db, {
    actorId: 'demo-admin-exp',
    action: 'settings.update',
    entity: 'settings',
    entityId: 'global',
    before: { holdMinutes: 10 },
    after: { holdMinutes: 15 },
  });

  const res = await runDemoReset(db, { demoMode: true, dataDir: null });
  expect(res.ok).toBe(true);
  if (!res.ok) return;
  expect(res.value.deletedExpiredDemoUsers).toBe(3);

  const remainingIds = (await db.select({ id: users.id }).from(users)).map((u) => u.id).sort();
  expect(remainingIds).toEqual(['demo-admin-live', 'demo-gate-live', 'real-admin']);

  const auditRes = await listAudit(db, {
    id: 'real-admin', name: 'Real Admin', email: 'real-admin@example.com',
    emailVerified: true, role: 'admin', locale: 'en', isDemo: false,
  });
  expect(auditRes.ok).toBe(true);
  if (!auditRes.ok) return;
  expect(auditRes.value.items).toHaveLength(1);
  expect(auditRes.value.items[0]).toMatchObject({
    actorId: 'demo-admin-exp',
    actorName: null,
    action: 'settings.update',
    entity: 'settings',
    entityId: 'global',
  });
});
