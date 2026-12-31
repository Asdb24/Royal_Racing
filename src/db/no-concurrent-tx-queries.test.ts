import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { addOns, orders, packageRaceDays, packages, payments, raceDays, raceDayStands, races, raceSeries, seats, stands, users, venues } from '@/db/schema';
import { createTestDbWithClient } from '@/db/testing';
import { guardSingleFlight } from '@/db/testing-single-flight';
import { readAddOnsState } from '@/importer/add-ons';
import { createLottery } from '@/modules/ballot';
import { holdPackageSeats, holdSeats } from '@/modules/booking';
import { createSimulatorGateway, settlePayment } from '@/modules/payments';

async function seedOnSalePackage(db: Db, venueId: number, d1Id: number, d2Id: number) {
  const [pkg] = await db.insert(packages).values({
    slug: 'tokyo-two-day-bundle',
    venueId,
    nameEn: 'Tokyo Two-Day Bundle',
    nameJa: '東京2日セット',
    nameVi: 'Gói 2 ngày Tokyo',
    status: 'on_sale',
    discountBps: 1000,
    isDemo: false,
  }).returning();
  await db.insert(packageRaceDays).values([
    { packageId: pkg!.id, raceDayId: d1Id, venueId, dayOrder: 1 },
    { packageId: pkg!.id, raceDayId: d2Id, venueId, dayOrder: 2 },
  ]);
  return pkg!;
}

async function seedWorld(db: Db) {
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [stand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish',
  }).returning();
  const [s1, s2] = await db.insert(seats).values([
    { standId: stand!.id, block: 1, row: 'A', number: 1, type: 'standard' },
    { standId: stand!.id, block: 1, row: 'A', number: 2, type: 'standard' },
  ]).returning();
  const first1 = new Date(Date.now() + 20 * 86_400_000);
  const first2 = new Date(Date.now() + 21 * 86_400_000);
  const first3 = new Date(Date.now() + 22 * 86_400_000);
  const [d1, d2, d3] = await db.insert(raceDays).values([
    { slug: 'tokyo-d1', venueId: venue!.id, onDate: '2027-05-29', firstRaceAt: first1, status: 'on_sale', dateStatus: 'confirmed' },
    { slug: 'tokyo-d2', venueId: venue!.id, onDate: '2027-05-30', firstRaceAt: first2, status: 'on_sale', dateStatus: 'confirmed' },
    { slug: 'tokyo-d3', venueId: venue!.id, onDate: '2027-05-31', firstRaceAt: first3, status: 'on_sale', dateStatus: 'confirmed' },
  ]).returning();
  const [series] = await db.insert(raceSeries).values({
    slug: 'derby', nameEn: 'Derby', sourceUrl: 'https://japanracing.jp/derby',
  }).returning();
  await db.insert(races).values({
    seriesId: series!.id, season: 2027, raceDayId: d2!.id, sourceGroup: 'jra-graded',
    dateStatus: 'confirmed', grade: 'G1', discipline: 'gallop', surface: 'turf',
    distanceM: 2400, sourceUrl: 'https://japanracing.jp/derby',
  });
  await db.insert(raceDayStands).values([
    { raceDayId: d1!.id, standId: stand!.id, venueId: venue!.id, priceMinor: 10000, currency: 'JPY' },
    { raceDayId: d2!.id, standId: stand!.id, venueId: venue!.id, priceMinor: 10000, currency: 'JPY' },
    { raceDayId: d3!.id, standId: stand!.id, venueId: venue!.id, priceMinor: 10000, currency: 'JPY' },
  ]);
  await db.insert(addOns).values({ kind: 'parking', nameEn: 'Parking', nameJa: '駐車', nameVi: 'Gửi xe' });
  await db.insert(users).values([
    { id: 'u-admin', name: 'Admin', email: 'admin@example.com', emailVerified: true, role: 'admin', isDemo: false },
    { id: 'u-cust', name: 'Cust', email: 'cust@example.com', emailVerified: true, role: 'customer', isDemo: false },
  ]);
  const [ord] = await db.insert(orders).values({
    code: 'RR23456789', userId: 'u-cust', raceDayId: d2!.id, status: 'pending',
    currency: 'JPY', totalMinor: 10000, locale: 'en', expiresAt: new Date(Date.now() + 600_000),
  }).returning();
  await db.execute(sql`INSERT INTO order_items (order_id, race_day_id, seat_id, stand_id, price_minor, currency) VALUES (${ord!.id}, ${d2!.id}, ${s2!.id}, ${stand!.id}, 10000, 'JPY')`);
  await db.execute(sql`INSERT INTO seat_claims (race_day_id, seat_id, user_id, order_id, state, expires_at) VALUES (${d2!.id}, ${s2!.id}, 'u-cust', ${ord!.id}, 'held', clock_timestamp() + interval '10 minutes')`);
  await db.insert(payments).values({ orderId: ord!.id, gateway: 'simulator', gatewayRef: 'sf-ref', amountMinor: 10000, currency: 'JPY', status: 'open' });
  createSimulatorGateway({ secret: 's'.repeat(32), siteUrl: 'http://localhost:3100' });
  const pkg = await seedOnSalePackage(db, venue!.id, d1!.id, d2!.id);
  return { seatId: s1!.id, d1: d1!, d2: d2!, d3: d3!, pkg };
}

describe('no overlapping queries on a single client or transaction', () => {
  it('completes add-on import checks, payment settlement, ballot setup, seat holds, and bundle holds without overlapping queries', async () => {
    const { db, client } = await createTestDbWithClient();
    const w = await seedWorld(db);
    const admin = (await db.select().from(users).where(eq(users.id, 'u-admin')))[0]!;
    const guard = guardSingleFlight(client);
    try {
      await db.transaction((tx) => readAddOnsState(tx as unknown as Db));
      const settled = await settlePayment(db, {
        gateway: 'simulator', eventId: 'sf-ev', gatewayRef: 'sf-ref', type: 'succeeded',
        amountMinor: 10000, currency: 'JPY', chargeRef: 'ch-sf', paidAt: new Date(),
      });
      expect(settled).toBe('PAID');
      const opens = new Date(Date.now() + 86_400_000);
      const closes = new Date(Date.now() + 5 * 86_400_000);
      const lotteryRes = await createLottery(
        db,
        { id: admin.id, name: admin.name, email: admin.email, emailVerified: true, role: 'admin', locale: 'en', isDemo: false },
        { raceDayId: w.d3.id, registrationOpensAt: opens, registrationClosesAt: closes },
        { masterSecret: 'm'.repeat(32) },
      );
      expect(lotteryRes.ok).toBe(true);
      const held = await holdSeats(db, { userId: 'u-cust', raceDayId: w.d2.id, seatIds: [w.seatId], locale: 'en' });
      expect(held.ok).toBe(true);
      const pkgHeld = await holdPackageSeats(db, { userId: 'u-cust', packageId: w.pkg.id, seatIds: [w.seatId], locale: 'en' });
      expect(pkgHeld.ok).toBe(true);
      expect(guard.overlaps).toBe(0);
    } finally {
      guard.restore();
    }
  });
});
