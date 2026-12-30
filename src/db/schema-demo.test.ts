import { eq, sql } from 'drizzle-orm';
import { expect, it } from 'vitest';
import type { InvoiceSnapshot } from '@/modules/invoicing';
import { queryRows, type Db } from './client';
import { getRootErrorMessage } from './error';
import { invoices, orders, raceDays, users, venues } from './schema';
import { createTestDb } from './testing';

function sampleSnapshot(orderCode: string): InvoiceSnapshot {
  return {
    orderCode,
    seller: { name: { en: 'S', ja: 'S', vi: 'S' }, address: { en: 'A', ja: 'A', vi: 'A' }, supportEmail: 's@example.com' },
    buyer: { name: 'B', email: 'b@example.com' },
    lines: [{
      kind: 'ticket', raceName: { en: 'R', ja: 'R', vi: 'R' }, venueName: { en: 'V', ja: 'V', vi: 'V' },
      standName: { en: 'Main', ja: 'Main', vi: 'Main' }, raceDate: '2027-05-30',
      seatLabels: ['A1'], unitMinor: 1000, quantity: 1, totalMinor: 1000,
    }],
    totals: { netMinor: 909, taxMinor: 91, taxRateBps: 1000, totalMinor: 1000, currency: 'JPY' },
    payment: { gateway: 'simulator', methodLabel: { en: 'Sim', ja: 'Sim', vi: 'Sim' }, transactionRef: 'r1', paidAt: '2027-01-01T00:00:00Z', status: 'paid' },
    refundPolicy: { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 },
  };
}

async function seedTwoInvoices(db: Db) {
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-2027-05-30', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date('2027-05-30T01:00:00Z'), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  await db.insert(users).values([
    { id: 'real-u', name: 'Real', email: 'real@example.com', emailVerified: true, isDemo: false },
    { id: 'demo-u', name: 'Demo', email: 'demo@demo.invalid', emailVerified: true, isDemo: true, demoKind: 'customer', demoExpiresAt: new Date(Date.now() + 86_400_000) },
  ]);
  const [realOrder] = await db.insert(orders).values({ code: 'RR23456789', userId: 'real-u', raceDayId: day!.id, status: 'paid', currency: 'JPY', totalMinor: 1000, locale: 'en', expiresAt: new Date('2027-05-30T00:00:00Z'), isDemo: false }).returning();
  const [demoOrder] = await db.insert(orders).values({ code: 'RR3456789A', userId: 'demo-u', raceDayId: day!.id, status: 'paid', currency: 'JPY', totalMinor: 1000, locale: 'en', expiresAt: new Date('2027-05-30T00:00:00Z'), isDemo: true }).returning();
  await db.insert(invoices).values([
    { number: 'RR-2027-000001', year: 2027, seq: 1, kind: 'invoice' as const, orderId: realOrder!.id, snapshot: sampleSnapshot('RR23456789'), totalMinor: 1000, currency: 'JPY' as const },
    { number: 'RR-2027-000002', year: 2027, seq: 2, kind: 'invoice' as const, orderId: demoOrder!.id, snapshot: sampleSnapshot('RR3456789A'), totalMinor: 1000, currency: 'JPY' as const },
  ]);
  return { realOrderId: realOrder!.id, demoOrderId: demoOrder!.id };
}

it('enforces users_demo_consistency and allows multiple concurrent demo users per role', async () => {
  const db = await createTestDb();
  await expect(db.insert(users).values({ id: 'bad-1', name: 'Bad', email: 'b1@demo.invalid', isDemo: false, demoKind: 'customer' })).rejects.toThrow();
  await expect(db.insert(users).values({ id: 'bad-2', name: 'Bad', email: 'b2@demo.invalid', isDemo: true, demoKind: 'customer', demoExpiresAt: null })).rejects.toThrow();
  await expect(db.insert(users).values({ id: 'bad-3', name: 'Bad', email: 'b3@demo.invalid', isDemo: true, demoKind: 'gate', demoExpiresAt: null })).rejects.toThrow();
  await expect(db.insert(users).values({ id: 'bad-4', name: 'Bad', email: 'b4@demo.invalid', isDemo: true, demoKind: 'admin', demoExpiresAt: null })).rejects.toThrow();

  const exp = new Date(Date.now() + 86_400_000);
  await db.insert(users).values([
    { id: 'c1', name: 'V1', email: 'c1@demo.invalid', emailVerified: true, isDemo: true, demoKind: 'customer', demoExpiresAt: exp },
    { id: 'c2', name: 'V2', email: 'c2@demo.invalid', emailVerified: true, isDemo: true, demoKind: 'customer', demoExpiresAt: exp },
    { id: 'g1', name: 'G1', email: 'g1@demo.invalid', emailVerified: true, role: 'gate', isDemo: true, demoKind: 'gate', demoExpiresAt: exp },
    { id: 'g2', name: 'G2', email: 'g2@demo.invalid', emailVerified: true, role: 'gate', isDemo: true, demoKind: 'gate', demoExpiresAt: exp },
    { id: 'da1', name: 'DA1', email: 'da1@demo.invalid', emailVerified: true, role: 'admin', isDemo: true, demoKind: 'admin', demoExpiresAt: exp },
    { id: 'da2', name: 'DA2', email: 'da2@demo.invalid', emailVerified: true, role: 'admin', isDemo: true, demoKind: 'admin', demoExpiresAt: exp },
  ]);
  expect(await queryRows<{ id: string }>(db, sql`SELECT id FROM users`)).toHaveLength(6);
});

it('ignores demo admins in prevent_last_admin_removal trigger', async () => {
  const db = await createTestDb();
  const exp = new Date(Date.now() + 86_400_000);
  await db.insert(users).values([
    { id: 'real-admin', name: 'Real Admin', email: 'real-admin@example.com', emailVerified: true, role: 'admin', isDemo: false },
    { id: 'demo-admin', name: 'Demo Admin', email: 'demo-admin@demo.invalid', emailVerified: true, role: 'admin', isDemo: true, demoKind: 'admin', demoExpiresAt: exp },
  ]);
  let errMessage = '';
  try {
    await db.delete(users).where(eq(users.id, 'real-admin'));
  } catch (err) {
    errMessage = getRootErrorMessage(err);
  }
  expect(errMessage).toMatch(/LAST_ADMIN/);
  await db.delete(users).where(eq(users.id, 'demo-admin'));
  expect(await queryRows<{ id: string }>(db, sql`SELECT id FROM users`)).toHaveLength(1);
});

it('keeps real invoices immutable and blocks demo invoice UPDATE even with royal.demo_reset on', async () => {
  const db = await createTestDb();
  const { realOrderId, demoOrderId } = await seedTwoInvoices(db);

  let delErr = '';
  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('royal.demo_reset', 'on', true)`);
      await tx.delete(invoices).where(eq(invoices.orderId, realOrderId));
    });
  } catch (err) {
    delErr = getRootErrorMessage(err);
  }
  expect(delErr).toMatch(/immutable/);

  let updErr = '';
  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('royal.demo_reset', 'on', true)`);
      await tx.update(invoices).set({ totalMinor: 0 }).where(eq(invoices.orderId, demoOrderId));
    });
  } catch (err) {
    updErr = getRootErrorMessage(err);
  }
  expect(updErr).toMatch(/immutable/);
});
