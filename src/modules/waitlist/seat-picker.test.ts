import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, seats, stands, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { getAvailability } from '@/modules/booking';
import { joinWaitlist, pickWaitlistSeats } from './index';
import { dbNow } from './waitlist-test-fixtures';

let db: Db;
let dayId: number;
let reservedStandId: number;
let generalStandId: number;

async function setupStand(
  seatSpecs: Array<{ block: number; row: string; number: number; type: 'standard' | 'wheelchair' | 'companion' }>,
) {
  const now = await dbNow(db);
  const [venue] = await db.insert(venues).values({
    slug: 'picker-venue', nameEn: 'Picker Park', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.6, lng: 139.5, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://example.com/p',
  }).returning();
  const [resStand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: seatSpecs.length, covered: true, trackView: 'finish',
  }).returning();
  const [genStand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'standing', kind: 'general', capacity: 3, covered: false, trackView: 'rail',
  }).returning();
  const resSeats = await db.insert(seats).values(seatSpecs.map((s) => ({ standId: resStand!.id, ...s }))).returning();
  const genSeats = await db.insert(seats).values([1, 2, 3].map((n) => ({
    standId: genStand!.id, block: 1, row: 'GA', number: n, type: 'standard' as const,
  }))).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'picker-day', venueId: venue!.id, onDate: '2027-06-01',
    firstRaceAt: new Date(now.getTime() + 10 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  await db.insert(raceDayStands).values([
    { raceDayId: day!.id, standId: resStand!.id, venueId: venue!.id, priceMinor: 5000, currency: 'JPY' },
    { raceDayId: day!.id, standId: genStand!.id, venueId: venue!.id, priceMinor: 1500, currency: 'JPY' },
  ]);
  await db.insert(users).values({
    id: 'p-u1', name: 'Picker U1', email: 'p-u1@example.com', emailVerified: true, role: 'customer', locale: 'en',
  });
  dayId = day!.id;
  reservedStandId = resStand!.id;
  generalStandId = genStand!.id;
  return { resSeats, genSeats, now };
}

beforeEach(async () => {
  db = await createTestDb();
});

describe('pickWaitlistSeats and orphan companion consistency', () => {
  it('picks contiguous cluster first and falls back to scattered standard seats', async () => {
    const { resSeats, now } = await setupStand([
      { block: 1, row: 'E', number: 1, type: 'standard' },
      { block: 1, row: 'E', number: 3, type: 'standard' },
      { block: 1, row: 'E', number: 4, type: 'standard' },
      { block: 1, row: 'E', number: 5, type: 'standard' },
    ]);
    const cluster = await pickWaitlistSeats(db, { raceDayId: dayId, standId: reservedStandId, quantity: 2, now });
    // Seats E1, E3, E4, E5: E3-E4 and E4-E5 both leave 1 orphan; E4-E5 is closer to row center (10.5).
    expect(cluster).toEqual({ seatIds: [resSeats[2]!.id, resSeats[3]!.id], includesWheelchairSeats: false });

    const scattered = await pickWaitlistSeats(db, { raceDayId: dayId, standId: reservedStandId, quantity: 4, now });
    expect(scattered?.includesWheelchairSeats).toBe(false);
    expect(scattered?.seatIds).toHaveLength(4);
  });

  it('pairs wheelchair and companion seats and refuses orphan companion seats across picker, availability, and join', async () => {
    const { resSeats, now } = await setupStand([
      { block: 1, row: 'E', number: 1, type: 'wheelchair' },
      { block: 1, row: 'E', number: 2, type: 'companion' },
    ]);
    const paired = await pickWaitlistSeats(db, { raceDayId: dayId, standId: reservedStandId, quantity: 2, now });
    expect(paired).toEqual({ seatIds: [resSeats[0]!.id, resSeats[1]!.id], includesWheelchairSeats: true });

    // Hold the wheelchair seat so the companion seat becomes an orphan.
    await db.execute(sql`
      INSERT INTO orders (code, user_id, race_day_id, status, currency, total_minor, locale, expires_at)
      VALUES ('RR23456789', 'p-u1', ${dayId}, 'pending', 'JPY', 5000, 'en', ${new Date(now.getTime() + 600_000).toISOString()}::timestamptz)
    `);
    await db.execute(sql`
      INSERT INTO seat_claims (race_day_id, seat_id, user_id, order_id, state, expires_at)
      VALUES (${dayId}, ${resSeats[0]!.id}, 'p-u1', (SELECT id FROM orders LIMIT 1), 'held', ${new Date(now.getTime() + 600_000).toISOString()}::timestamptz)
    `);

    expect(await pickWaitlistSeats(db, { raceDayId: dayId, standId: reservedStandId, quantity: 1, now })).toBeNull();
    const avail = await getAvailability(db, dayId, { asOf: now });
    expect(avail.find((a) => a.standCode === 'finish')?.free).toBe(0);
    const joined = await joinWaitlist(db, { userId: 'p-u1', raceDayId: dayId, standId: reservedStandId, quantity: 1 });
    expect(joined.ok).toBe(true);
  });

  it('picks general standing seats in id order and returns null when short', async () => {
    const { genSeats, now } = await setupStand([{ block: 1, row: 'E', number: 1, type: 'standard' }]);
    const ok = await pickWaitlistSeats(db, { raceDayId: dayId, standId: generalStandId, quantity: 2, now });
    expect(ok).toEqual({ seatIds: [genSeats[0]!.id, genSeats[1]!.id], includesWheelchairSeats: false });
    expect(await pickWaitlistSeats(db, { raceDayId: dayId, standId: generalStandId, quantity: 4, now })).toBeNull();
  });

  it('pairs both adjacent companions with one wheelchair for C-W-C qty 3', async () => {
    const { resSeats, now } = await setupStand([
      { block: 1, row: 'E', number: 1, type: 'companion' },
      { block: 1, row: 'E', number: 2, type: 'wheelchair' },
      { block: 1, row: 'E', number: 3, type: 'companion' },
    ]);
    const picked = await pickWaitlistSeats(db, { raceDayId: dayId, standId: reservedStandId, quantity: 3, now });
    expect(picked).toEqual({
      seatIds: resSeats.map((s) => s.id).sort((a, b) => a - b),
      includesWheelchairSeats: true,
    });
  });
});
