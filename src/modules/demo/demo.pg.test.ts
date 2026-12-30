import crypto from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { getRootErrorMessage } from '@/db/error';
import { invoices, orders, raceDays, sessions, users, venues } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import type { InvoiceSnapshot } from '@/modules/invoicing';
import { runDemoReset, signInDemoRole } from './index';

const AUTH_SECRET = 'pg-demo-test-auth-secret-0123456789ab';
const SITE_URL = 'http://localhost:3220';

let pgCtx: PgTestDb;

beforeEach(async () => {
  pgCtx = await createPgTestDb();
});

afterEach(async () => {
  await pgCtx.drop();
});

function sampleSnapshot(orderCode: string): InvoiceSnapshot {
  return {
    orderCode,
    seller: { name: { en: 'S', ja: 'S', vi: 'S' }, address: { en: 'A', ja: 'A', vi: 'A' }, supportEmail: 's@example.com' },
    buyer: { name: 'B', email: 'b@example.com' },
    lines: [{
      kind: 'ticket', raceName: { en: 'R', ja: 'R', vi: 'R' }, venueName: { en: 'V', ja: 'V', vi: 'V' },
      standName: { en: 'Main', ja: 'Main', vi: 'Main' }, raceDate: '2027-05-30',
      seatLabels: ['A1'], unitMinor: 5000, quantity: 1, totalMinor: 5000,
    }],
    totals: { netMinor: 4545, taxMinor: 455, taxRateBps: 1000, totalMinor: 5000, currency: 'JPY' },
    payment: { gateway: 'simulator', methodLabel: { en: 'Sim', ja: 'Sim', vi: 'Sim' }, transactionRef: 'r1', paidAt: '2027-01-01T00:00:00Z', status: 'paid' },
    refundPolicy: { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 },
  };
}

async function seedRealInvoice(db: Db, userId: string): Promise<number> {
  const [venue] = await db.insert(venues).values({
    slug: `pg-tokyo-${crypto.randomBytes(3).toString('hex')}`,
    nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [day] = await db.insert(raceDays).values({
    slug: `pg-day-${crypto.randomBytes(3).toString('hex')}`, venueId: venue!.id,
    onDate: '2027-05-30', firstRaceAt: new Date('2027-05-30T01:00:00Z'), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  const [realOrder] = await db.insert(orders).values({
    code: 'RR23456789', userId, raceDayId: day!.id, status: 'paid', currency: 'JPY',
    totalMinor: 5000, locale: 'en', expiresAt: new Date('2027-05-30T00:00:00Z'), isDemo: false,
  }).returning();
  await db.insert(invoices).values({
    number: 'RR-2027-000001', year: 2027, seq: 1, kind: 'invoice' as const,
    orderId: realOrder!.id, snapshot: sampleSnapshot('RR23456789'), totalMinor: 5000, currency: 'JPY' as const,
  });
  return realOrder!.id;
}

it('caps concurrent demo sign-ins at maxActiveSessions and maxActiveSessionsPerIp without overshooting', async () => {
  const results = await Promise.all(
    Array.from({ length: 12 }, (_, idx) =>
      signInDemoRole(pgCtx.db, {
        demoMode: true, role: 'customer', locale: 'en', authSecret: AUTH_SECRET,
        siteUrl: SITE_URL, clientIp: `198.51.100.${idx + 1}`, maxActiveSessions: 5,
      }),
    ),
  );
  expect(results.filter((r) => r.ok)).toHaveLength(5);
  expect(results.filter((r) => !r.ok && r.error === 'TOO_MANY_SESSIONS')).toHaveLength(7);
  expect(await pgCtx.db.select().from(sessions)).toHaveLength(5);

  const sameIp = await Promise.all(
    Array.from({ length: 6 }, () =>
      signInDemoRole(pgCtx.db, {
        demoMode: true, role: 'customer', locale: 'en', authSecret: AUTH_SECRET,
        siteUrl: SITE_URL, clientIp: '203.0.113.42', maxRequestsPerIp: 20, maxActiveSessions: 50, maxActiveSessionsPerIp: 2,
      }),
    ),
  );
  expect(sameIp.filter((r) => r.ok)).toHaveLength(2);
  expect(sameIp.filter((r) => !r.ok && r.error === 'TOO_MANY_SESSIONS_FOR_IP')).toHaveLength(4);
});

it('allows only one concurrent runDemoReset to hold the lock at a time', async () => {
  let releaseHold!: () => void;
  let firstRun!: Promise<unknown>;
  const entered = new Promise<void>((resolve) => {
    const holdPromise = new Promise<void>((res) => { releaseHold = res; });
    firstRun = runDemoReset(pgCtx.db, {
      demoMode: true,
      dataDir: null,
      hooks: {
        onStep: async (step) => {
          if (step === 'after_protect_active') {
            resolve();
            await holdPromise;
          }
        },
      },
    });
  });

  await entered;
  expect(await runDemoReset(pgCtx.db, { demoMode: true, dataDir: null })).toEqual({ ok: false, error: 'ALREADY_RUNNING' });
  releaseHold();
  await firstRun;
});

it('enforces real PG triggers for demo admins and real invoices', async () => {
  const db = pgCtx.db;
  await db.insert(users).values([
    { id: 'pg-real-admin', name: 'Real Admin', email: 'pg-real-admin@example.com', emailVerified: true, role: 'admin', isDemo: false },
    { id: 'pg-demo-admin', name: 'Demo Admin', email: 'pg-demo-admin@demo.invalid', emailVerified: true, role: 'admin', isDemo: true, demoKind: 'admin', demoExpiresAt: new Date(Date.now() + 86_400_000) },
  ]);

  let lastAdminErr = '';
  try { await db.delete(users).where(eq(users.id, 'pg-real-admin')); } catch (err) { lastAdminErr = getRootErrorMessage(err); }
  expect(lastAdminErr).toMatch(/LAST_ADMIN/);

  const realOrderId = await seedRealInvoice(db, 'pg-real-admin');
  let immutErr = '';
  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('royal.demo_reset', 'on', true)`);
      await tx.delete(invoices).where(eq(invoices.orderId, realOrderId));
    });
  } catch (err) {
    immutErr = getRootErrorMessage(err);
  }
  expect(immutErr).toMatch(/immutable/);
});
