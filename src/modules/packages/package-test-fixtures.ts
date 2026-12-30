import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import {
  payments,
  raceDays,
  raceDayStands,
  raceSeries,
  races,
  seats,
  stands,
  users,
  venues,
} from '@/db/schema';
import { buildStandSeats } from '@/modules/booking';
import type { Viewer } from '@/modules/identity';
import { changePackageStatus, createPackage, setPackageDays } from './index';

export const TEST_PKG_BALLOT_SECRET = 'pkg-ballot-test-master-secret-0123456789';
export const TEST_PKG_AUTH_SECRET = 'pkg-auth-test-secret-0123456789abcdef0123';

export interface PackageTestWorld {
  venueId: number;
  otherVenueId: number;
  dayIds: [number, number, number];
  daySlugs: [string, string, string];
  otherDayId: number;
  seriesId: number;
  finishStandId: number;
  mainStandId: number;
  standingStandId: number;
  finishSeats: number[];
  wheelchairSeatId: number;
  companionSeatId: number;
  mainSeats: number[];
  standingSeats: number[];
  admin: Viewer;
  demoAdmin: Viewer;
  users: string[];
  demoUser: string;
  unverifiedUser: string;
}

export async function dbNow(db: Db): Promise<Date> {
  const res = (await db.execute(sql`SELECT clock_timestamp() AS now`)) as {
    rows: Array<{ now: Date | string }>;
  };
  return new Date(res.rows[0]!.now);
}

async function seedPkgVenuesAndStands(db: Db) {
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo-pkg', nameEn: 'Tokyo Racecourse', nameJa: '東京競馬場',
    country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo', lat: 35.66, lng: 139.48,
    surface: ['turf'], direction: 'left', disciplines: ['gallop'], organiser: 'JRA',
    status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [otherVenue] = await db.insert(venues).values({
    slug: 'kyoto-pkg', nameEn: 'Kyoto Racecourse', nameJa: '京都競馬場',
    country: 'JP', region: 'Kyoto', timezone: 'Asia/Tokyo', lat: 34.9, lng: 135.72,
    surface: ['turf'], direction: 'right', disciplines: ['gallop'], organiser: 'JRA',
    status: 'active', sourceUrl: 'https://japanracing.jp/kyoto',
  }).returning();
  const [finishStand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 24, covered: true, trackView: 'finish',
  }).returning();
  const [mainStand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'main', kind: 'reserved', capacity: 24, covered: true, trackView: 'mid',
  }).returning();
  const [standingStand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'standing', kind: 'general', capacity: 10, covered: false, trackView: 'rail',
  }).returning();
  return { venue: venue!, otherVenue: otherVenue!, finishStand: finishStand!, mainStand: mainStand!, standingStand: standingStand! };
}

async function seedPkgUsers(db: Db, now: Date) {
  const admin: Viewer = { id: 'adm-real', name: 'Real Admin', email: 'adm@example.com', emailVerified: true, role: 'admin', locale: 'en', isDemo: false };
  const demoAdmin: Viewer = { id: 'adm-demo', name: 'Demo Admin', email: 'adm-demo@demo.invalid', emailVerified: true, role: 'admin', locale: 'en', isDemo: true, demoKind: 'admin' };
  const exp = new Date(now.getTime() + 86_400_000);
  const userIds = ['u1', 'u2', 'u3', 'u4', 'u5'];
  await db.insert(users).values([
    { id: admin.id, name: admin.name, email: admin.email, emailVerified: true, role: 'admin', locale: 'en' },
    { id: demoAdmin.id, name: demoAdmin.name, email: demoAdmin.email, emailVerified: true, role: 'admin', locale: 'en', isDemo: true, demoKind: 'admin', demoExpiresAt: exp },
    { id: 'u-demo', name: 'Demo User', email: 'u-demo@demo.invalid', emailVerified: true, role: 'customer', locale: 'en', isDemo: true, demoKind: 'customer', demoExpiresAt: exp },
    { id: 'u-unverified', name: 'Unverified', email: 'unv@example.com', emailVerified: false, role: 'customer', locale: 'en' },
    ...userIds.map((id, i) => ({
      id, name: `User ${id}`, email: `${id}@example.com`, emailVerified: true, role: 'customer' as const,
      locale: i === 1 ? 'ja' as const : i === 2 ? 'vi' as const : 'en' as const,
    })),
  ]);
  return { admin, demoAdmin, userIds };
}

async function seedPkgSeats(db: Db, finishStandId: number, mainStandId: number, standingStandId: number) {
  const finishRows = await db.insert(seats).values(buildStandSeats({ kind: 'reserved', capacity: 24 }).slice(0, 24).map((s) => ({ standId: finishStandId, ...s }))).returning({ id: seats.id, type: seats.type });
  const mainRows = await db.insert(seats).values(buildStandSeats({ kind: 'reserved', capacity: 24 }).slice(0, 24).map((s) => ({ standId: mainStandId, ...s }))).returning({ id: seats.id, type: seats.type });
  const standingRows = await db.insert(seats).values(buildStandSeats({ kind: 'general', capacity: 10 }).map((s) => ({ standId: standingStandId, ...s }))).returning({ id: seats.id });
  let wheelchairSeatId = finishRows.find((r) => r.type === 'wheelchair')?.id ?? 0;
  let companionSeatId = finishRows.find((r) => r.type === 'companion')?.id ?? 0;
  if (!wheelchairSeatId || !companionSeatId) {
    const [wc] = await db.insert(seats).values({ standId: finishStandId, block: 9, row: 'Z', number: 1, type: 'wheelchair' }).returning({ id: seats.id });
    const [cp] = await db.insert(seats).values({ standId: finishStandId, block: 9, row: 'Z', number: 2, type: 'companion' }).returning({ id: seats.id });
    wheelchairSeatId = wc!.id;
    companionSeatId = cp!.id;
  }
  return { finishSeats: finishRows.filter((r) => r.type === 'standard').map((r) => r.id), wheelchairSeatId, companionSeatId, mainSeats: mainRows.filter((r) => r.type === 'standard').map((r) => r.id), standingSeats: standingRows.map((r) => r.id) };
}

export async function seedPackageWorld(db: Db): Promise<PackageTestWorld> {
  const now = await dbNow(db);
  const { venue, otherVenue, finishStand, mainStand, standingStand } = await seedPkgVenuesAndStands(db);
  const seatIds = await seedPkgSeats(db, finishStand.id, mainStand.id, standingStand.id);
  const dayRows = await db.insert(raceDays).values([
    { slug: 'tokyo-pkg-d1', venueId: venue.id, onDate: '2027-06-05', firstRaceAt: new Date(now.getTime() + 20 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed' },
    { slug: 'tokyo-pkg-d2', venueId: venue.id, onDate: '2027-06-06', firstRaceAt: new Date(now.getTime() + 21 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed' },
    { slug: 'tokyo-pkg-d3', venueId: venue.id, onDate: '2027-06-12', firstRaceAt: new Date(now.getTime() + 27 * 86_400_000), status: 'draft', dateStatus: 'tentative' },
    { slug: 'kyoto-pkg-d1', venueId: otherVenue.id, onDate: '2027-06-07', firstRaceAt: new Date(now.getTime() + 22 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed' },
  ]).returning({ id: raceDays.id, slug: raceDays.slug });
  const [series] = await db.insert(raceSeries).values({ slug: 'tokyo-spring-series', nameEn: 'Tokyo Spring', nameJa: '東京春開催', sourceUrl: 'https://japanracing.jp/spring' }).returning({ id: raceSeries.id });
  const [series2] = await db.insert(raceSeries).values({ slug: 'tokyo-spring-cup', nameEn: 'Spring Cup', nameJa: '春カップ', sourceUrl: 'https://japanracing.jp/spring-cup' }).returning({ id: raceSeries.id });
  await db.insert(races).values([
    { raceDayId: dayRows[0]!.id, seriesId: series!.id, season: 2027, grade: 'G2', distanceM: 2000, surface: 'turf', sourceGroup: 'jra-graded', sourceUrl: 'https://japanracing.jp/spring' },
    { raceDayId: dayRows[1]!.id, seriesId: series2!.id, season: 2027, grade: 'G1', distanceM: 2400, surface: 'turf', sourceGroup: 'jra-graded', sourceUrl: 'https://japanracing.jp/spring-cup' },
  ]);
  await db.insert(raceDayStands).values([
    { raceDayId: dayRows[0]!.id, standId: finishStand.id, venueId: venue.id, priceMinor: 10_000, currency: 'JPY' },
    { raceDayId: dayRows[0]!.id, standId: mainStand.id, venueId: venue.id, priceMinor: 6_000, currency: 'JPY' },
    { raceDayId: dayRows[0]!.id, standId: standingStand.id, venueId: venue.id, priceMinor: 2_000, currency: 'JPY' },
    { raceDayId: dayRows[1]!.id, standId: finishStand.id, venueId: venue.id, priceMinor: 12_000, currency: 'JPY' },
    { raceDayId: dayRows[1]!.id, standId: mainStand.id, venueId: venue.id, priceMinor: 7_000, currency: 'JPY' },
    { raceDayId: dayRows[1]!.id, standId: standingStand.id, venueId: venue.id, priceMinor: 2_500, currency: 'JPY' },
  ]);
  const { admin, demoAdmin, userIds } = await seedPkgUsers(db, now);
  return {
    venueId: venue.id, otherVenueId: otherVenue.id, dayIds: [dayRows[0]!.id, dayRows[1]!.id, dayRows[2]!.id],
    daySlugs: [dayRows[0]!.slug, dayRows[1]!.slug, dayRows[2]!.slug], otherDayId: dayRows[3]!.id, seriesId: series!.id,
    finishStandId: finishStand.id, mainStandId: mainStand.id, standingStandId: standingStand.id,
    ...seatIds, admin, demoAdmin, users: userIds, demoUser: 'u-demo', unverifiedUser: 'u-unverified',
  };
}

export async function createOnSalePackage(
  db: Db,
  actor: Viewer,
  fx: PackageTestWorld,
  opts: { slug?: string; discountBps?: number; raceDayIds?: number[] } = {},
): Promise<number> {
  const created = await createPackage(db, actor, {
    slug: opts.slug ?? 'spring-double-pass',
    venueId: fx.venueId,
    nameEn: 'Spring Double Pass',
    nameJa: '春の2日間パック',
    nameVi: 'Gói mùa xuân 2 ngày',
    discountBps: opts.discountBps ?? 1_500,
  });
  if (!created.ok) throw new Error(`createPackage failed: ${created.error}`);
  const withDays = await setPackageDays(db, actor, {
    packageId: created.value.id,
    expectedVersion: created.value.version,
    raceDayIds: opts.raceDayIds ?? [fx.dayIds[0], fx.dayIds[1]],
  });
  if (!withDays.ok) throw new Error(`setPackageDays failed: ${withDays.error}`);
  const onSale = await changePackageStatus(db, actor, {
    packageId: created.value.id,
    from: 'draft',
    to: 'on_sale',
    expectedVersion: withDays.value.version,
  });
  if (!onSale.ok) throw new Error(`changePackageStatus failed: ${onSale.error}`);
  return created.value.id;
}

export async function insertOpenPayment(
  db: Db,
  orderId: number,
  ref: string,
  amountMinor: number,
  currency: 'JPY' | 'USD' = 'JPY',
): Promise<void> {
  await db.insert(payments).values({
    orderId, gateway: 'simulator', gatewayRef: ref, amountMinor, currency, status: 'open',
  });
}

export async function truncatePackageWorld(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`ALTER TABLE audit_logs DISABLE TRIGGER USER`);
    await tx.execute(sql`ALTER TABLE invoices DISABLE TRIGGER USER`);
    await tx.execute(sql`
      TRUNCATE TABLE
        outbox, refunds, invoices, tickets, payment_events, payments,
        order_add_ons, order_items, seat_claims, orders,
        lottery_entries, lotteries, package_race_days, packages, race_alerts,
        race_day_stands, races, race_days,
        race_series, seats, stands, venues, sessions, accounts, verifications, users, audit_logs
      RESTART IDENTITY CASCADE
    `);
    await tx.execute(sql`ALTER TABLE invoices ENABLE TRIGGER USER`);
    await tx.execute(sql`ALTER TABLE audit_logs ENABLE TRIGGER USER`);
  });
}
