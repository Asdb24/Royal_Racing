import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { invoices, orders, raceDays, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { getInvoiceForViewer } from './query';

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  const demoExpiresAt = new Date(Date.now() + 86_400_000);
  await db.insert(users).values([
    { id: 'demo-owner', name: 'Demo Owner', email: 'demo-owner@demo.invalid', emailVerified: true, role: 'customer', isDemo: true, demoKind: 'customer', demoExpiresAt },
    { id: 'demo-admin', name: 'Demo Admin', email: 'demo-admin@demo.invalid', emailVerified: true, role: 'admin', isDemo: true, demoKind: 'admin', demoExpiresAt },
    { id: 'real-admin', name: 'Real Admin', email: 'real-admin@example.com', emailVerified: true, role: 'admin', isDemo: false },
  ]);
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo-inv', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo-inv',
  }).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-inv-day', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date('2027-05-30T01:00:00Z'), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  const [order] = await db.insert(orders).values({
    code: 'RR23456789', userId: 'demo-owner', raceDayId: day!.id, status: 'paid',
    currency: 'JPY', totalMinor: 5000, locale: 'en', expiresAt: new Date('2027-05-30T00:00:00Z'), isDemo: true,
  }).returning();
  await db.insert(invoices).values({
    number: 'RR-2027-000001', year: 2027, seq: 1, kind: 'invoice', orderId: order!.id,
    totalMinor: 5000, currency: 'JPY',
    snapshot: {
      orderCode: 'RR23456789',
      seller: { name: { en: 'S', ja: 'S', vi: 'S' }, address: { en: 'A', ja: 'A', vi: 'A' }, supportEmail: 's@example.com' },
      buyer: { name: 'Demo Owner', email: 'demo-owner@demo.invalid' },
      lines: [{ kind: 'ticket', raceName: { en: 'R', ja: 'R', vi: 'R' }, venueName: { en: 'V', ja: 'V', vi: 'V' }, standName: { en: 'Main', ja: 'Main', vi: 'Main' }, raceDate: '2027-05-30', seatLabels: ['A1'], unitMinor: 5000, quantity: 1, totalMinor: 5000 }],
      totals: { netMinor: 4545, taxMinor: 455, taxRateBps: 1000, totalMinor: 5000, currency: 'JPY' },
      payment: { gateway: 'simulator', methodLabel: { en: 'Sim', ja: 'Sim', vi: 'Sim' }, transactionRef: 'r1', paidAt: '2027-01-01T00:00:00Z', status: 'paid' },
      refundPolicy: { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 },
    },
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

it('rejects demo owner and demo admin invoice reads when DEMO_MODE is off', async () => {
  vi.stubEnv('DEMO_MODE', 'false');
  expect(await getInvoiceForViewer(db, { number: 'RR-2027-000001', viewer: { id: 'demo-owner', role: 'customer', isDemo: true } })).toBeNull();
  expect(await getInvoiceForViewer(db, { number: 'RR-2027-000001', viewer: { id: 'demo-admin', role: 'admin', isDemo: true } })).toBeNull();
  expect(await getInvoiceForViewer(db, { number: 'RR-2027-000001', viewer: { id: 'real-admin', role: 'admin', isDemo: false } })).not.toBeNull();

  vi.stubEnv('DEMO_MODE', 'true');
  expect(await getInvoiceForViewer(db, { number: 'RR-2027-000001', viewer: { id: 'demo-owner', role: 'customer', isDemo: true } })).not.toBeNull();
  expect(await getInvoiceForViewer(db, { number: 'RR-2027-000001', viewer: { id: 'demo-admin', role: 'admin', isDemo: true } })).not.toBeNull();
});
