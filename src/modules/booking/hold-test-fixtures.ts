import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import { queryRows, type Db } from '@/db/client';
import * as schema from '@/db/schema';
import { raceDays, raceDayStands, seatClaims, seats, stands, users, venues } from '@/db/schema';
import { buildStandSeats } from './layout';

export interface BookingPgFixture {
  venueId: number;
  otherVenueId: number;
  raceDayId: number;
  finishStandId: number;
  standingStandId: number;
  finishSeats: number[];
  finishByLabel: Map<string, number>;
  standingSeats: number[];
  otherVenueSeatId: number;
  userIds: string[];
}

export async function dbNow(db: Db): Promise<Date> {
  const rows = await queryRows<{ now: Date | string }>(db, sql`SELECT clock_timestamp() AS now`);
  return new Date(rows[0]!.now);
}

async function insertTwoVenues(db: Db) {
  const [venue] = await db
    .insert(venues)
    .values({
      slug: 'tokyo',
      nameEn: 'Tokyo Racecourse',
      nameJa: '東京競馬場',
      country: 'JP',
      region: 'Tokyo',
      timezone: 'Asia/Tokyo',
      lat: 35.6625,
      lng: 139.485,
      surface: ['dirt', 'turf'],
      direction: 'left',
      disciplines: ['gallop'],
      organiser: 'JRA',
      status: 'active',
      circumferenceM: 2083,
      sourceUrl: 'https://japanracing.jp/tokyo',
    })
    .returning();
  const [otherVenue] = await db
    .insert(venues)
    .values({
      slug: 'nakayama',
      nameEn: 'Nakayama Racecourse',
      nameJa: '中山競馬場',
      country: 'JP',
      region: 'Chiba',
      timezone: 'Asia/Tokyo',
      lat: 35.725,
      lng: 139.962,
      surface: ['dirt', 'turf'],
      direction: 'right',
      disciplines: ['gallop'],
      organiser: 'JRA',
      status: 'active',
      circumferenceM: 1840,
      sourceUrl: 'https://japanracing.jp/nakayama',
    })
    .returning();
  return { venue: venue!, otherVenue: otherVenue! };
}

async function insertStandsAndSeats(db: Db, venueId: number, otherVenueId: number) {
  const [finishStand] = await db
    .insert(stands)
    .values({ venueId, code: 'finish', kind: 'reserved', capacity: 180, covered: true, trackView: 'finish' })
    .returning();
  const [standingStand] = await db
    .insert(stands)
    .values({ venueId, code: 'standing', kind: 'general', capacity: 20, covered: false, trackView: 'rail' })
    .returning();
  const [otherStand] = await db
    .insert(stands)
    .values({ venueId: otherVenueId, code: 'finish', kind: 'reserved', capacity: 18, covered: true, trackView: 'finish' })
    .returning();

  const finishRows = await db
    .insert(seats)
    .values(buildStandSeats({ kind: 'reserved', capacity: 180 }).map((s) => ({ standId: finishStand!.id, ...s })))
    .returning({ id: seats.id, row: seats.row, number: seats.number, type: seats.type });
  const standingRows = await db
    .insert(seats)
    .values(buildStandSeats({ kind: 'general', capacity: 20 }).map((s) => ({ standId: standingStand!.id, ...s })))
    .returning({ id: seats.id });
  const [otherSeat] = await db
    .insert(seats)
    .values({ standId: otherStand!.id, block: 1, row: 'A', number: 1, type: 'standard' })
    .returning({ id: seats.id });

  return {
    finishStandId: finishStand!.id,
    standingStandId: standingStand!.id,
    finishSeats: finishRows.filter((r) => r.type === 'standard').map((r) => r.id),
    finishByLabel: new Map(finishRows.map((r) => [`${r.row}${r.number}`, r.id])),
    standingSeats: standingRows.map((r) => r.id),
    otherVenueSeatId: otherSeat!.id,
  };
}

export async function seedBookingFixture(db: Db, userCount = 55): Promise<BookingPgFixture> {
  const { venue, otherVenue } = await insertTwoVenues(db);
  const standInfo = await insertStandsAndSeats(db, venue.id, otherVenue.id);
  const now = await dbNow(db);
  const [day] = await db
    .insert(raceDays)
    .values({
      slug: 'tokyo-2027-05-30',
      venueId: venue.id,
      onDate: '2027-05-30',
      firstRaceAt: new Date(now.getTime() + 24 * 60 * 60_000),
      status: 'on_sale',
      dateStatus: 'confirmed',
    })
    .returning();

  await db.insert(raceDayStands).values([
    { raceDayId: day!.id, standId: standInfo.finishStandId, venueId: venue.id, priceMinor: 30000, currency: 'JPY' },
    { raceDayId: day!.id, standId: standInfo.standingStandId, venueId: venue.id, priceMinor: 2000, currency: 'JPY' },
  ]);

  const userIds = Array.from({ length: userCount }, (_, i) => `user-${i}`);
  await db.insert(users).values(
    userIds.map((id) => ({ id, name: `User ${id}`, email: `${id}@example.com`, emailVerified: true })),
  );

  return { venueId: venue.id, otherVenueId: otherVenue.id, raceDayId: day!.id, ...standInfo, userIds };
}

export async function race<T>(
  pool: pg.Pool,
  n: number,
  fn: (db: Db, index: number) => Promise<T>,
): Promise<T[]> {
  const clients = await Promise.all(Array.from({ length: n }, () => pool.connect()));
  let releaseGate!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseGate = resolve;
  });

  try {
    const tasks = clients.map(async (client, index) => {
      const clientDb = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
      await gate;
      return fn(clientDb, index);
    });
    releaseGate();
    return await Promise.all(tasks);
  } finally {
    for (const client of clients) client.release();
  }
}

export async function claimOwner(db: Db, raceDayId: number, seatId: number) {
  const rows = await db
    .select()
    .from(seatClaims)
    .where(sql`${seatClaims.raceDayId} = ${raceDayId} AND ${seatClaims.seatId} = ${seatId}`);
  return rows[0] ?? null;
}

export function resetBookingState(db: Db) {
  return db.execute(sql`
    TRUNCATE TABLE
      seat_claims, order_items, orders, race_day_stands, races, race_days,
      race_series, seats, stands, venues, sessions, accounts, verifications, users
    RESTART IDENTITY CASCADE
  `);
}
