import { eq, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import {
  payments,
  raceDays,
  raceDayStands,
  seats,
  stands,
  users,
  venues,
} from '@/db/schema';
import { buildStandSeats } from '@/modules/booking';
import type { Viewer } from '@/modules/identity';
import { generateSeedCommitment } from './seed-crypto';

export const TEST_BALLOT_SECRET = 'ballot-test-master-secret-0123456789abcd';
export const TEST_BALLOT_ROTATED = 'ballot-test-rotated-secret-9876543210wxy';

export interface BallotTestWorld {
  venueId: number;
  otherVenueId: number;
  raceDayId: number;
  raceDaySlug: string;
  finishStandId: number;
  standingStandId: number;
  otherStandId: number;
  finishSeats: number[];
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

async function seedVenuesAndStands(db: Db, finishCapacity: number) {
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo-ballot', nameEn: 'Tokyo Racecourse', nameJa: '東京競馬場',
    country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo', lat: 35.66, lng: 139.48,
    surface: ['turf'], direction: 'left', disciplines: ['gallop'], organiser: 'JRA',
    status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [otherVenue] = await db.insert(venues).values({
    slug: 'kyoto-ballot', nameEn: 'Kyoto Racecourse', nameJa: '京都競馬場',
    country: 'JP', region: 'Kyoto', timezone: 'Asia/Tokyo', lat: 34.9, lng: 135.72,
    surface: ['turf'], direction: 'right', disciplines: ['gallop'], organiser: 'JRA',
    status: 'active', sourceUrl: 'https://japanracing.jp/kyoto',
  }).returning();
  const [finishStand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: finishCapacity, covered: true, trackView: 'finish',
  }).returning();
  const [standingStand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'standing', kind: 'general', capacity: 10, covered: false, trackView: 'rail',
  }).returning();
  const [otherStand] = await db.insert(stands).values({
    venueId: otherVenue!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish',
  }).returning();
  return { venue: venue!, otherVenue: otherVenue!, finishStand: finishStand!, standingStand: standingStand!, otherStand: otherStand! };
}

async function seedTestUsers(db: Db, now: Date) {
  const admin: Viewer = {
    id: 'adm-real', name: 'Real Admin', email: 'adm@example.com',
    emailVerified: true, role: 'admin', locale: 'en', isDemo: false,
  };
  const demoAdmin: Viewer = {
    id: 'adm-demo', name: 'Demo Admin', email: 'adm-demo@demo.invalid',
    emailVerified: true, role: 'admin', locale: 'en', isDemo: true, demoKind: 'admin',
  };
  const userIds = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'];
  const exp = new Date(now.getTime() + 86_400_000);
  await db.insert(users).values([
    { id: admin.id, name: admin.name, email: admin.email, emailVerified: true, role: 'admin', locale: 'en' },
    { id: demoAdmin.id, name: demoAdmin.name, email: demoAdmin.email, emailVerified: true, role: 'admin', locale: 'en', isDemo: true, demoKind: 'admin', demoExpiresAt: exp },
    { id: 'u-demo', name: 'Demo Customer', email: 'u-demo@demo.invalid', emailVerified: true, role: 'customer', locale: 'en', isDemo: true, demoKind: 'customer', demoExpiresAt: exp },
    { id: 'u-unverified', name: 'Unverified', email: 'unv@example.com', emailVerified: false, role: 'customer', locale: 'en' },
    ...userIds.map((id, idx) => ({
      id, name: `User ${id}`, email: `${id}@example.com`, emailVerified: true,
      role: 'customer' as const, locale: idx === 1 ? 'ja' as const : idx === 2 ? 'vi' as const : 'en' as const,
    })),
  ]);
  return { admin, demoAdmin, userIds };
}

export async function seedBallotWorld(db: Db, opts: { finishCapacity?: number } = {}): Promise<BallotTestWorld> {
  const now = await dbNow(db);
  const finishCapacity = opts.finishCapacity ?? 18;
  const { venue, otherVenue, finishStand, standingStand, otherStand } = await seedVenuesAndStands(db, finishCapacity);
  const finishRows = await db.insert(seats).values(
    buildStandSeats({ kind: 'reserved', capacity: finishCapacity }).slice(0, finishCapacity).map((s) => ({ standId: finishStand.id, ...s })),
  ).returning({ id: seats.id, type: seats.type });
  const standingRows = await db.insert(seats).values(
    buildStandSeats({ kind: 'general', capacity: 10 }).map((s) => ({ standId: standingStand.id, ...s })),
  ).returning({ id: seats.id });
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-derby-ballot', venueId: venue.id, onDate: '2027-05-30',
    firstRaceAt: new Date(now.getTime() + 10 * 86_400_000),
    status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  await db.insert(raceDayStands).values([
    { raceDayId: day!.id, standId: finishStand.id, venueId: venue.id, priceMinor: 10000, currency: 'JPY' },
    { raceDayId: day!.id, standId: standingStand.id, venueId: venue.id, priceMinor: 2000, currency: 'JPY' },
  ]);
  const { admin, demoAdmin, userIds } = await seedTestUsers(db, now);
  return {
    venueId: venue.id, otherVenueId: otherVenue.id, raceDayId: day!.id, raceDaySlug: day!.slug,
    finishStandId: finishStand.id, standingStandId: standingStand.id, otherStandId: otherStand.id,
    finishSeats: finishRows.filter((r) => r.type === 'standard').map((r) => r.id),
    standingSeats: standingRows.map((r) => r.id),
    admin, demoAdmin, users: userIds, demoUser: 'u-demo', unverifiedUser: 'u-unverified',
  };
}

export async function insertOpenPayment(
  db: Db, orderId: number, ref: string, amountMinor: number, currency: 'JPY' | 'USD' = 'JPY',
) {
  await db.insert(payments).values({
    orderId, gateway: 'simulator', gatewayRef: ref, amountMinor, currency, status: 'open',
  });
}

export async function insertDemoLotterySql(
  db: Db,
  input: {
    raceDayId: number;
    registrationOpensAt: Date;
    registrationClosesAt: Date;
    claimWindowHours?: number;
    masterSecret?: string;
  },
): Promise<{ lotteryId: number; status: 'scheduled' | 'open'; seedCommitment: string }> {
  const now = await dbNow(db);
  const status: 'scheduled' | 'open' =
    input.registrationOpensAt.getTime() <= now.getTime() ? 'open' : 'scheduled';
  const claimWindowHours = input.claimWindowHours ?? 48;
  const { seedCommitment, seedSecretCiphertext } = generateSeedCommitment(
    input.masterSecret ?? TEST_BALLOT_SECRET,
    input.raceDayId,
  );
  const res = (await db.execute(sql`
    INSERT INTO lotteries (
      race_day_id, status, registration_opens_at, registration_closes_at,
      claim_window_hours, seed_commitment, seed_secret_ciphertext, is_demo
    ) VALUES (
      ${input.raceDayId}, ${status}::lottery_status,
      ${input.registrationOpensAt.toISOString()}::timestamptz,
      ${input.registrationClosesAt.toISOString()}::timestamptz,
      ${claimWindowHours}, ${seedCommitment}, ${seedSecretCiphertext}, true
    ) RETURNING id
  `)) as { rows: Array<{ id: number }> };
  return { lotteryId: Number(res.rows[0]!.id), status, seedCommitment };
}

export async function shiftLotteryPastClose(db: Db, lotteryId: number) {
  const now = await dbNow(db);
  await db.execute(sql`
    UPDATE lotteries
    SET registration_opens_at = ${new Date(now.getTime() - 2 * 3_600_000).toISOString()}::timestamptz,
        registration_closes_at = ${new Date(now.getTime() - 60_000).toISOString()}::timestamptz
    WHERE id = ${lotteryId}
  `);
}

export async function shiftRaceDayCutoffPassed(db: Db, raceDayId: number) {
  const now = await dbNow(db);
  await db.update(raceDays)
    .set({ firstRaceAt: new Date(now.getTime() + 30 * 60_000) })
    .where(eq(raceDays.id, raceDayId));
}

export async function truncateBallotWorld(db: Db): Promise<void> {
  // Audit rows and invoices refuse every removal, so their guards are off while the test database is emptied.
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
