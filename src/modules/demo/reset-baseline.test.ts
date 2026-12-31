import { eq, sql } from 'drizzle-orm';
import { expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, settings, stands, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import {
  DEFAULT_REFUND_POLICY_VALUES,
  DEFAULT_STAND_PRICES,
} from '@/lib/baseline-defaults';
import { DEFAULT_BOOKING_LIMITS } from '@/lib/booking-limits';
import { adminCancelRaceDay, changeRaceDayStatus, setRaceDayGateOpen } from '@/modules/admin';
import { getLimits } from '@/modules/booking';
import type { Viewer } from '@/modules/identity';
import { DEFAULT_REFUND_POLICY } from '@/modules/tickets';
import { runDemoReset } from './index';
import { enableDemoModeForTest } from './demo-test-fixtures';

enableDemoModeForTest();

async function seedVenuesForBaseline(db: Db) {
  const [jpVenue] = await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [usVenue] = await db.insert(venues).values({
    slug: 'churchill', nameEn: 'Churchill', country: 'US', region: 'Kentucky', timezone: 'America/Kentucky/Louisville',
    lat: 38.2, lng: -85.77, surface: ['dirt'], direction: 'left', disciplines: ['gallop'],
    organiser: 'US', status: 'active', sourceUrl: 'https://www.churchilldowns.com',
  }).returning();
  const [closedVenue] = await db.insert(venues).values({
    slug: 'retired-track', nameEn: 'Retired Track', country: 'US', region: 'Ohio', timezone: 'America/New_York',
    lat: 39.1, lng: -84.5, surface: ['dirt'], direction: 'left', disciplines: ['gallop'],
    organiser: 'US', status: 'closed', sourceUrl: 'https://example.com/retired',
  }).returning();

  const [jpStand] = await db.insert(stands).values({ venueId: jpVenue!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish' }).returning();
  const [usStand] = await db.insert(stands).values({ venueId: usVenue!.id, code: 'bend', kind: 'reserved', capacity: 10, covered: false, trackView: 'bend' }).returning();
  const [closedStand] = await db.insert(stands).values({ venueId: closedVenue!.id, code: 'main', kind: 'reserved', capacity: 10, covered: true, trackView: 'main' }).returning();

  return { jpVenue: jpVenue!, usVenue: usVenue!, closedVenue: closedVenue!, jpStand: jpStand!, usStand: usStand!, closedStand: closedStand! };
}

it('restores prices, booking limits, and refund policy from shared baseline defaults', async () => {
  const db = await createTestDb();
  const { jpVenue, usVenue, jpStand, usStand } = await seedVenuesForBaseline(db);
  const future = new Date(Date.now() + 14 * 86_400_000);
  const [jpDay] = await db.insert(raceDays).values({ slug: 'jp-day', venueId: jpVenue.id, onDate: '2027-05-30', firstRaceAt: future, status: 'on_sale', dateStatus: 'confirmed' }).returning();
  const [usDay] = await db.insert(raceDays).values({ slug: 'us-day', venueId: usVenue.id, onDate: '2027-05-01', firstRaceAt: future, status: 'on_sale', dateStatus: 'confirmed' }).returning();
  await db.insert(raceDayStands).values([
    { raceDayId: jpDay!.id, standId: jpStand.id, venueId: jpVenue.id, priceMinor: 99999, currency: 'JPY' },
    { raceDayId: usDay!.id, standId: usStand.id, venueId: usVenue.id, priceMinor: 99999, currency: 'USD' },
  ]);

  const saved = {
    jpFinish: DEFAULT_STAND_PRICES.JP.prices.finish,
    usBend: DEFAULT_STAND_PRICES.US.prices.bend,
    holdMinutes: DEFAULT_BOOKING_LIMITS.holdMinutes,
    fullBeforeHours: DEFAULT_REFUND_POLICY_VALUES.fullBeforeHours,
    partialBps: DEFAULT_REFUND_POLICY_VALUES.partialBps,
  };
  try {
    DEFAULT_STAND_PRICES.JP.prices.finish = 42000;
    DEFAULT_STAND_PRICES.US.prices.bend = 5100;
    DEFAULT_BOOKING_LIMITS.holdMinutes = 14;
    DEFAULT_REFUND_POLICY_VALUES.fullBeforeHours = 120;
    DEFAULT_REFUND_POLICY_VALUES.partialBps = 7500;

    const res = await runDemoReset(db, { demoMode: true, dataDir: null });
    expect(res.ok).toBe(true);

    const priceRows = await db.select().from(raceDayStands);
    expect(priceRows.find((r) => r.raceDayId === jpDay!.id)?.priceMinor).toBe(42000);
    expect(priceRows.find((r) => r.raceDayId === usDay!.id)?.priceMinor).toBe(5100);
    expect((await db.select().from(settings).where(eq(settings.key, 'hold_minutes')))[0]?.value).toBe(14);
    expect((await db.select().from(settings).where(eq(settings.key, 'refund_policy')))[0]?.value).toEqual({
      fullBeforeHours: 120, partialBeforeHours: 48, partialBps: 7500,
    });
    expect((await db.select().from(raceDays).where(eq(raceDays.id, jpDay!.id)))[0]?.refundPolicy).toEqual({
      fullBeforeHours: 120, partialBeforeHours: 48, partialBps: 7500,
    });
    expect(DEFAULT_REFUND_POLICY).toEqual({
      fullBeforeHours: 120, partialBeforeHours: 48, partialBps: 7500,
    });
    await db.execute(sql`DELETE FROM settings WHERE key = 'hold_minutes'`);
    expect((await getLimits(db)).holdMinutes).toBe(14);
  } finally {
    DEFAULT_STAND_PRICES.JP.prices.finish = saved.jpFinish;
    DEFAULT_STAND_PRICES.US.prices.bend = saved.usBend;
    DEFAULT_BOOKING_LIMITS.holdMinutes = saved.holdMinutes;
    DEFAULT_REFUND_POLICY_VALUES.fullBeforeHours = saved.fullBeforeHours;
    DEFAULT_REFUND_POLICY_VALUES.partialBps = saved.partialBps;
  }
});

it('restores every admin-reachable race day status and draft back to on_sale while skipping closed venues', async () => {
  const db = await createTestDb();
  const { jpVenue, closedVenue, jpStand, closedStand } = await seedVenuesForBaseline(db);
  const demoAdmin: Viewer = {
    id: 'demo-admin-status', name: 'Demo Admin', email: 'admin-status@demo.invalid',
    emailVerified: true, role: 'admin', locale: 'en', isDemo: true, demoKind: 'admin',
  };
  await db.insert(users).values({
    id: demoAdmin.id, name: demoAdmin.name, email: demoAdmin.email, emailVerified: true,
    role: 'admin', isDemo: true, demoKind: 'admin', demoExpiresAt: new Date(Date.now() + 86_400_000),
  });

  const future = new Date(Date.now() + 14 * 86_400_000);
  const past = new Date(Date.now() - 2 * 3_600_000);
  const [dayClosed, dayCancelled, dayClosedCancelled, dayFinished, dayDraft, dayGatePolicy, dayClosedVenue] =
    await db.insert(raceDays).values([
      { slug: 'd-closed', venueId: jpVenue.id, onDate: '2027-06-01', firstRaceAt: future, status: 'on_sale', dateStatus: 'confirmed' },
      { slug: 'd-cancelled', venueId: jpVenue.id, onDate: '2027-06-02', firstRaceAt: future, status: 'on_sale', dateStatus: 'confirmed' },
      { slug: 'd-closed-cancelled', venueId: jpVenue.id, onDate: '2027-06-03', firstRaceAt: future, status: 'on_sale', dateStatus: 'confirmed' },
      { slug: 'd-finished', venueId: jpVenue.id, onDate: '2027-06-04', firstRaceAt: past, status: 'on_sale', dateStatus: 'confirmed' },
      { slug: 'd-draft', venueId: jpVenue.id, onDate: '2027-06-05', firstRaceAt: future, status: 'draft', dateStatus: 'confirmed' },
      { slug: 'd-gate-policy', venueId: jpVenue.id, onDate: '2027-06-06', firstRaceAt: future, status: 'on_sale', dateStatus: 'confirmed', refundPolicy: { fullBeforeHours: 24, partialBeforeHours: 12, partialBps: 1000 } },
      { slug: 'd-closed-venue', venueId: closedVenue.id, onDate: '2027-06-07', firstRaceAt: future, status: 'closed', dateStatus: 'confirmed' },
    ]).returning();

  await db.insert(raceDayStands).values([
    ...[dayClosed!, dayCancelled!, dayClosedCancelled!, dayFinished!, dayDraft!, dayGatePolicy!].map((d) => ({
      raceDayId: d.id, standId: jpStand.id, venueId: jpVenue.id, priceMinor: 10000, currency: 'JPY' as const,
    })),
    { raceDayId: dayClosedVenue!.id, standId: closedStand.id, venueId: closedVenue.id, priceMinor: 5000, currency: 'USD' as const },
  ]);

  expect((await changeRaceDayStatus(db, demoAdmin, { raceDayId: dayClosed!.id, from: 'on_sale', to: 'closed' })).ok).toBe(true);
  expect((await adminCancelRaceDay(db, demoAdmin, { raceDayId: dayCancelled!.id, confirmVenueName: 'Tokyo', note: 'weather' })).ok).toBe(true);
  expect((await changeRaceDayStatus(db, demoAdmin, { raceDayId: dayClosedCancelled!.id, from: 'on_sale', to: 'closed' })).ok).toBe(true);
  expect((await adminCancelRaceDay(db, demoAdmin, { raceDayId: dayClosedCancelled!.id, confirmVenueName: 'Tokyo', note: 'weather' })).ok).toBe(true);
  expect((await changeRaceDayStatus(db, demoAdmin, { raceDayId: dayFinished!.id, from: 'on_sale', to: 'closed' })).ok).toBe(true);
  expect((await changeRaceDayStatus(db, demoAdmin, { raceDayId: dayFinished!.id, from: 'closed', to: 'finished' })).ok).toBe(true);
  expect((await setRaceDayGateOpen(db, demoAdmin, { raceDayId: dayGatePolicy!.id, gateOpen: true })).ok).toBe(true);

  const res = await runDemoReset(db, { demoMode: true, dataDir: null });
  expect(res.ok).toBe(true);

  const rows = await db.select().from(raceDays);
  const bySlug = new Map(rows.map((r) => [r.slug, r]));
  for (const slug of ['d-closed', 'd-cancelled', 'd-closed-cancelled', 'd-finished', 'd-draft', 'd-gate-policy']) {
    expect(bySlug.get(slug), slug).toMatchObject({
      status: 'on_sale',
      gateOpen: false,
      refundPolicy: DEFAULT_REFUND_POLICY_VALUES,
    });
  }
  expect(bySlug.get('d-closed-venue')?.status).toBe('closed');
});
