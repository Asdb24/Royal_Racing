import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import {
  orders,
  raceDays,
  raceDayStands,
  seatClaims,
  seats,
  stands,
  users,
  venues,
} from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { buildStandSeats } from '@/modules/booking';
import { GET } from './route';

let testDb: Db;

vi.mock('@/db/client', async () => {
  const actual = await vi.importActual<typeof import('@/db/client')>('@/db/client');
  return { ...actual, db: () => testDb };
});

async function seedVenueAndDay() {
  const [venue] = await testDb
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
  const [finish] = await testDb
    .insert(stands)
    .values({ venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 180, covered: true, trackView: 'finish' })
    .returning();
  const [day] = await testDb
    .insert(raceDays)
    .values({
      slug: 'tokyo-2027-05-30',
      venueId: venue!.id,
      onDate: '2027-05-30',
      firstRaceAt: new Date(Date.now() + 86_400_000),
      status: 'on_sale',
      dateStatus: 'confirmed',
    })
    .returning();
  await testDb.insert(raceDayStands).values({
    raceDayId: day!.id,
    standId: finish!.id,
    venueId: venue!.id,
    priceMinor: 30000,
    currency: 'JPY',
  });
  return { day: day!, finish: finish! };
}

async function seedRouteFixture() {
  const { day, finish } = await seedVenueAndDay();
  const seatRows = await testDb
    .insert(seats)
    .values(buildStandSeats({ kind: 'reserved', capacity: 180 }).map((s) => ({ standId: finish.id, ...s })))
    .returning({ id: seats.id });
  await testDb.insert(users).values({
    id: 'secret-user-id',
    name: 'Private Name',
    email: 'private@example.com',
    emailVerified: true,
  });
  const future = new Date(Date.now() + 600_000);
  const [ord] = await testDb
    .insert(orders)
    .values({
      code: 'RRABCDEFGH',
      userId: 'secret-user-id',
      raceDayId: day.id,
      status: 'pending',
      currency: 'JPY',
      totalMinor: 30000,
      locale: 'en',
      expiresAt: future,
    })
    .returning({ id: orders.id });
  await testDb.insert(seatClaims).values({
    raceDayId: day.id,
    seatId: seatRows[0]!.id,
    userId: 'secret-user-id',
    orderId: ord!.id,
    state: 'held',
    expiresAt: future,
  });
  return { slug: day.slug };
}

beforeEach(async () => {
  testDb = await createTestDb();
});

describe('GET /api/race-days/[slug]/availability', () => {
  it('returns no-store JSON without userId, orderId, or email', async () => {
    const fx = await seedRouteFixture();
    const req = new Request(`http://localhost:3000/api/race-days/${fx.slug}/availability?stand=finish`);
    const res = await GET(req, { params: Promise.resolve({ slug: fx.slug }) });

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const json = await res.json();
    expect(typeof json.serverTime).toBe('string');
    expect(json.salesStatus).toBe('on_sale');
    expect(json.stands).toHaveLength(1);
    expect(json.seats).toHaveLength(180);
    expect(JSON.stringify(json)).not.toMatch(/userId|orderId|email|private@example\.com|secret-user-id/);
  });

  it('returns 404 for draft race days without leaking prices or seats', async () => {
    const { day } = await seedVenueAndDay();
    const { eq } = await import('drizzle-orm');
    await testDb.update(raceDays).set({ status: 'draft' }).where(eq(raceDays.id, day.id));
    const res = await GET(
      new Request(`http://localhost:3000/api/race-days/${day.slug}/availability?stand=finish`),
      { params: Promise.resolve({ slug: day.slug }) },
    );
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ error: 'NOT_FOUND' });
  });

  it('returns 404 for unknown slug and 400 for invalid stand', async () => {
    const fx = await seedRouteFixture();
    const missing = await GET(new Request('http://localhost:3000/api/race-days/nope/availability'), {
      params: Promise.resolve({ slug: 'nope' }),
    });
    expect(missing.status).toBe(404);

    const badStand = await GET(
      new Request(`http://localhost:3000/api/race-days/${fx.slug}/availability?stand=vip`),
      { params: Promise.resolve({ slug: fx.slug }) },
    );
    expect(badStand.status).toBe(400);
  });
});
