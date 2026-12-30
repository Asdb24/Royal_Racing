import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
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
  users,
  venues,
} from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { holdSeats } from '@/modules/booking';
import { DEFAULT_REFUND_POLICY_VALUES } from '@/lib/baseline-defaults';
import { allocateInvoiceNumber, INVOICE_COUNTER_LOCK_KEY } from '@/modules/invoicing';
import { settlePayment } from '@/modules/payments';
import {
  DEFAULT_RESET_LEASE_SECONDS,
  readDemoLastResetAt,
  runDemoReset,
} from './index';
import { restoreDemoBaseline } from './reset-restore';

async function seedVenueAndDay(db: Db, slug: string, opts: { withPrice?: boolean; status?: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled'; gateOpen?: boolean; seatCount?: number; venueSlug?: string } = {}) {
  const venueSlug = opts.venueSlug ?? `v-${slug}`;
  const existingVenues = await db.select().from(venues).where(eq(venues.slug, venueSlug));
  const venue = existingVenues[0] ?? (await db.insert(venues).values({
    slug: venueSlug, nameEn: `Venue ${venueSlug}`, country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning())[0]!;

  const existingStands = await db.select().from(stands).where(eq(stands.venueId, venue.id));
  const stand = existingStands[0] ?? (await db.insert(stands).values({
    venueId: venue.id, code: 'finish', kind: 'reserved', capacity: 100, covered: true, trackView: 'finish',
  }).returning())[0]!;

  const count = opts.seatCount ?? 4;
  const seatRows = count > 0
    ? await db.insert(seats).values(
        Array.from({ length: count }, (_, idx) => ({
          standId: stand.id, block: 1, row: `R${slug.slice(0, 6)}`, number: idx + 1, type: 'standard' as const,
        })),
      ).returning()
    : [];

  const [day] = await db.insert(raceDays).values({
    slug, venueId: venue.id, onDate: '2027-06-15',
    firstRaceAt: new Date(Date.now() + 14 * 86_400_000),
    status: opts.status ?? 'on_sale',
    gateOpen: opts.gateOpen ?? false,
    dateStatus: 'confirmed',
  }).returning();

  if (opts.withPrice !== false) {
    await db.insert(raceDayStands).values({
      raceDayId: day!.id, standId: stand.id, venueId: venue.id, priceMinor: 77777, currency: 'JPY',
    });
  }
  return { venue, stand, day: day!, seatRows };
}

describe('NR-1 invoice counter lock key', () => {
  it('shares a dedicated advisory lock key between allocateInvoiceNumber and reset', async () => {
    const db = await createTestDb();
    expect(typeof INVOICE_COUNTER_LOCK_KEY).toBe('number');
    expect(Number.isInteger(INVOICE_COUNTER_LOCK_KEY)).toBe(true);
    const alloc = await db.transaction((tx) =>
      allocateInvoiceNumber(tx as unknown as Db, new Date('2027-05-01T00:00:00Z')),
    );
    expect(alloc).toEqual({ number: 'RR-2027-000001', year: 2027, seq: 1 });
    const [counter] = await db.select().from(invoiceCounters);
    expect(counter?.last).toBe(1);

    const res = await runDemoReset(db, { demoMode: true, dataDir: null });
    expect(res.ok && res.value.invoiceCounterReset).toBe(true);
    expect(await db.select().from(invoiceCounters)).toHaveLength(0);
  });
});

describe('NR-2 protect race days with real/active orders and unpriced drafts', () => {
  it('does not touch race days with real orders, active demo checkouts, or missing race_day_stands', async () => {
    const db = await createTestDb();
    const realDay = await seedVenueAndDay(db, 'real-day', { status: 'closed', gateOpen: true });
    const demoActiveDay = await seedVenueAndDay(db, 'demo-active-day', { status: 'closed', gateOpen: true });
    const unpricedDraft = await seedVenueAndDay(db, 'no-rds-day', { status: 'draft', withPrice: false, seatCount: 0 });
    const cleanDay = await seedVenueAndDay(db, 'clean-day', { status: 'closed', gateOpen: true });

    const customPolicy = { fullBeforeHours: 24, partialBeforeHours: 12, partialBps: 2500 };
    await db.update(raceDays).set({ refundPolicy: customPolicy }).where(eq(raceDays.id, realDay.day.id));
    await db.update(raceDays).set({ refundPolicy: customPolicy }).where(eq(raceDays.id, demoActiveDay.day.id));
    await db.update(raceDays).set({ refundPolicy: customPolicy }).where(eq(raceDays.id, cleanDay.day.id));

    await db.insert(users).values([
      { id: 'real-u', name: 'Real', email: 'real@example.com', emailVerified: true, role: 'customer', isDemo: false },
      { id: 'demo-u', name: 'Demo', email: 'demo@demo.invalid', emailVerified: true, role: 'customer', isDemo: true, demoKind: 'customer', demoExpiresAt: new Date(Date.now() + 86_400_000) },
    ]);

    const hReal = await holdSeats(db, { userId: 'real-u', raceDayId: realDay.day.id, seatIds: [realDay.seatRows[0]!.id], locale: 'en' });
    await db.update(raceDays).set({ status: 'on_sale' }).where(eq(raceDays.id, realDay.day.id));
    await db.update(raceDays).set({ status: 'on_sale' }).where(eq(raceDays.id, demoActiveDay.day.id));
    expect(hReal.ok).toBe(false);

    const hRealOk = await holdSeats(db, { userId: 'real-u', raceDayId: realDay.day.id, seatIds: [realDay.seatRows[0]!.id], locale: 'en' });
    const hDemoOk = await holdSeats(db, { userId: 'demo-u', raceDayId: demoActiveDay.day.id, seatIds: [demoActiveDay.seatRows[0]!.id], locale: 'en' });
    if (!hRealOk.ok || !hDemoOk.ok) throw new Error('hold failed');

    await db.insert(payments).values({ orderId: hRealOk.value.orderId, gateway: 'simulator', gatewayRef: 'p-real', amountMinor: 77777, currency: 'JPY', status: 'open' });
    await settlePayment(db, { gateway: 'simulator', eventId: 'e-real', gatewayRef: 'p-real', type: 'succeeded', amountMinor: 77777, currency: 'JPY', chargeRef: 'c-real', paidAt: new Date() });

    await db.update(raceDays).set({ status: 'cancelled', gateOpen: true, refundPolicy: customPolicy }).where(eq(raceDays.id, realDay.day.id));
    await db.update(raceDays).set({ status: 'closed', gateOpen: true, refundPolicy: customPolicy }).where(eq(raceDays.id, demoActiveDay.day.id));

    const res = await runDemoReset(db, { demoMode: true, dataDir: null });
    expect(res.ok).toBe(true);

    const bySlug = new Map((await db.select().from(raceDays)).map((d) => [d.slug, d]));
    const pricesByDay = new Map((await db.select().from(raceDayStands)).map((p) => [p.raceDayId, p.priceMinor]));

    expect(bySlug.get('real-day')).toMatchObject({ status: 'cancelled', gateOpen: true, refundPolicy: customPolicy });
    expect(pricesByDay.get(realDay.day.id)).toBe(77777);

    expect(bySlug.get('demo-active-day')).toMatchObject({ status: 'closed', gateOpen: true, refundPolicy: customPolicy });
    expect(pricesByDay.get(demoActiveDay.day.id)).toBe(77777);

    expect(bySlug.get('no-rds-day')?.status).toBe('draft');

    expect(bySlug.get('clean-day')).toMatchObject({ status: 'on_sale', gateOpen: false, refundPolicy: DEFAULT_REFUND_POLICY_VALUES });
    expect(pricesByDay.get(cleanDay.day.id)).toBe(30000);
    expect(await db.select().from(invoices)).toHaveLength(1);
    expect(unpricedDraft.day.id).toBeGreaterThan(0);
  });
});

describe('NR-2 demo checkout paid while the reset runs', () => {
  it('leaves the race day of a demo order that was just paid as it is', async () => {
    const db = await createTestDb();
    const { day, seatRows } = await seedVenueAndDay(db, 'just-paid-day');
    await db.insert(users).values({
      id: 'demo-paid', name: 'Demo', email: 'paid@demo.invalid', emailVerified: true, role: 'customer',
      isDemo: true, demoKind: 'customer', demoExpiresAt: new Date(Date.now() + 86_400_000),
    });
    const held = await holdSeats(db, { userId: 'demo-paid', raceDayId: day.id, seatIds: [seatRows[0]!.id], locale: 'en' });
    if (!held.ok) throw new Error('hold failed');
    await db.insert(payments).values({ orderId: held.value.orderId, gateway: 'simulator', gatewayRef: 'p-demo', amountMinor: 77777, currency: 'JPY', status: 'open' });
    await settlePayment(db, { gateway: 'simulator', eventId: 'e-demo', gatewayRef: 'p-demo', type: 'succeeded', amountMinor: 77777, currency: 'JPY', chargeRef: 'c-demo', paidAt: new Date() });
    await db.update(raceDays).set({ gateOpen: true }).where(eq(raceDays.id, day.id));

    await restoreDemoBaseline(db, null);

    const [after] = await db.select().from(raceDays).where(eq(raceDays.id, day.id));
    const [price] = await db.select().from(raceDayStands).where(eq(raceDayStands.raceDayId, day.id));
    expect(after?.gateOpen).toBe(true);
    expect(price?.priceMinor).toBe(77777);
  });
});

describe('NR-3 live demo checkout created mid-reset', () => {
  it('re-checks unexpired pending status before deletion so mid-reset holds survive', async () => {
    const db = await createTestDb();
    const { day, seatRows } = await seedVenueAndDay(db, 'nr3-day');
    await db.insert(users).values([
      { id: 'demo-mid', name: 'Demo Mid', email: 'mid@demo.invalid', emailVerified: true, isDemo: true, demoKind: 'customer', demoExpiresAt: new Date(Date.now() + 86_400_000) },
      { id: 'demo-old', name: 'Demo Old', email: 'old@demo.invalid', emailVerified: true, isDemo: true, demoKind: 'customer', demoExpiresAt: new Date(Date.now() - 86_400_000) },
    ]);
    await db.insert(orders).values({
      code: 'RR23456789', userId: 'demo-old', raceDayId: day.id, status: 'cancelled',
      currency: 'JPY', totalMinor: 77777, locale: 'en', expiresAt: new Date(Date.now() - 60_000), isDemo: true,
    });

    let createdOrderId = 0;
    const res = await runDemoReset(db, {
      demoMode: true,
      dataDir: null,
      hooks: {
        onStep: async (step) => {
          if (step === 'after_protect_active') {
            const held = await holdSeats(db, { userId: 'demo-mid', raceDayId: day.id, seatIds: [seatRows[0]!.id], locale: 'en' });
            if (!held.ok) throw new Error('mid-reset hold failed');
            createdOrderId = held.value.orderId;
          }
        },
      },
    });
    expect(res.ok).toBe(true);
    expect(createdOrderId).toBeGreaterThan(0);
    expect(await db.select().from(orders).where(eq(orders.id, createdOrderId))).toHaveLength(1);
    expect(await db.select().from(seatClaims).where(eq(seatClaims.orderId, createdOrderId))).toHaveLength(1);
  });
});

describe('NR-5 stale real customer deletion triggers expire_payment outbox job', () => {
  it('enqueues expire_payment for open payments on stale customer pending orders', async () => {
    const db = await createTestDb();
    const { day, seatRows } = await seedVenueAndDay(db, 'nr5-day');
    await db.insert(users).values({
      id: 'stale-real', name: 'Stale Real', email: 'stale@example.com', emailVerified: true,
      role: 'customer', isDemo: false, createdAt: new Date(Date.now() - 31 * 86_400_000),
    });
    const held = await holdSeats(db, { userId: 'stale-real', raceDayId: day.id, seatIds: [seatRows[0]!.id], locale: 'en' });
    if (!held.ok) throw new Error('hold failed');
    const [pay] = await db.insert(payments).values({
      orderId: held.value.orderId, gateway: 'simulator', gatewayRef: 'stale-sim-1',
      amountMinor: 77777, currency: 'JPY', status: 'open',
    }).returning();

    const res = await runDemoReset(db, { demoMode: true, dataDir: null });
    expect(res.ok && res.value.deletedStaleRealUsers).toBe(1);
    expect((await db.select().from(payments).where(eq(payments.id, pay!.id)))[0]?.status).toBe('expired');
    expect((await db.select().from(orders).where(eq(orders.id, held.value.orderId)))[0]?.status).toBe('cancelled');
    expect(await db.select().from(seatClaims)).toHaveLength(0);
    const jobs = await db.select().from(outbox);
    expect(jobs.map((j) => j.dedupeKey)).toEqual([`expire_payment:${pay!.id}`]);
  });
});

describe('NR-6 and NR-7 import conflict and lease loss', () => {
  it('reports contentRestored=false when importAll returns adminConflicts (NR-6)', async () => {
    const db = await createTestDb();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-nr6-'));
    try {
      await db.insert(venues).values({
        slug: 'tokyo', nameEn: 'Edited Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
        lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
        organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo', editedByAdminAt: new Date(),
      });
      fs.writeFileSync(
        path.join(dir, 'venues.csv'),
        'slug,name_en,name_ja,country,region,timezone,lat,lng,surface,direction,discipline,organiser,status,circumference_m,source_url\n' +
          'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.66,139.48,turf,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo\n',
      );
      const res = await runDemoReset(db, { demoMode: true, dataDir: dir });
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.value.contentRestored).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('aborts with LEASE_LOST and leaves demo_last_reset_at untouched when another runner steals the lease (NR-7)', async () => {
    expect(DEFAULT_RESET_LEASE_SECONDS).toBeGreaterThan(300);
    const db = await createTestDb();
    const { day } = await seedVenueAndDay(db, 'nr7-day', { status: 'closed', gateOpen: true });
    const earlier = new Date('2026-01-01T03:00:00.000Z');
    await db.execute(sql`INSERT INTO settings (key, value, version) VALUES ('demo_last_reset_at', to_jsonb(${earlier.toISOString()}::text), 1)`);

    const res = await runDemoReset(db, {
      demoMode: true,
      dataDir: null,
      hooks: {
        onStep: async (step) => {
          if (step === 'after_reset_invoice_counter') {
            await db.execute(sql`
              UPDATE settings
              SET value = jsonb_build_object('runId', 'intruder', 'lockedUntil', (clock_timestamp() + interval '10 minutes')::text)
              WHERE key = 'demo_reset_lock'
            `);
          }
        },
      },
    });
    expect(res).toEqual({ ok: false, error: 'LEASE_LOST' });
    expect((await readDemoLastResetAt(db))?.toISOString()).toBe(earlier.toISOString());
    expect((await db.select().from(raceDays).where(eq(raceDays.id, day.id)))[0]?.status).toBe('closed');
    const [lockRow] = await db.select().from(settings).where(eq(settings.key, 'demo_reset_lock'));
    expect((lockRow?.value as { runId?: string })?.runId).toBe('intruder');
  });
});

describe('NR-8 batched deletion', () => {
  it('deletes more than one batch (>50) of demo orders cleanly using array parameters (NR-8)', async () => {
    const db = await createTestDb();
    const { day } = await seedVenueAndDay(db, 'nr8-day', { seatCount: 0 });
    const codeChars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    const values = Array.from({ length: 65 }, (_, idx) => {
      const c1 = codeChars[Math.floor(idx / 32)]!;
      const c2 = codeChars[idx % 32]!;
      return {
        code: `RR222222${c1}${c2}`, raceDayId: day.id, status: 'cancelled' as const,
        currency: 'JPY' as const, totalMinor: 1000, locale: 'en' as const,
        expiresAt: new Date(Date.now() - 60_000), isDemo: true,
      };
    });
    await db.insert(orders).values(values);

    const res = await runDemoReset(db, { demoMode: true, dataDir: null });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.deletedOrders).toBe(65);
    expect(await db.select().from(orders)).toHaveLength(0);
  });
});
