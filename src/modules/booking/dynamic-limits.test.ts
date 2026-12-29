import { describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, seats, settings, stands, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { holdSeats } from './hold';
import { getLimits } from './limits';

async function seedDynamicLimitWorld(db: Db) {
  await db
    .insert(settings)
    .values([
      { key: 'tickets_per_day', value: 8 },
      { key: 'hold_minutes', value: 15 },
    ])
    .onConflictDoUpdate({
      target: settings.key,
      set: { value: sql`excluded.value` },
    });
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [stand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 20, covered: true, trackView: 'finish',
  }).returning();
  const seatRows = await db.insert(seats).values(
    Array.from({ length: 10 }, (_, i) => ({
      standId: stand!.id, block: 1, row: 'E', number: i + 1, type: 'standard' as const,
    })),
  ).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-2027-05-30', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date(Date.now() + 7 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  await db.insert(raceDayStands).values({
    raceDayId: day!.id, standId: stand!.id, venueId: venue!.id, priceMinor: 3000, currency: 'JPY',
  });
  await db.insert(users).values({ id: 'u-lim', name: 'Limit Tester', email: 'lim@example.com', emailVerified: true });
  return { raceDayId: day!.id, seatIds: seatRows.map((s) => s.id) };
}

describe('S-2 & U-8 dynamic booking limits', () => {
  it('allows holding 8 seats for 15 minutes and enforces limit=8 from settings', async () => {
    const db = await createTestDb();
    const { raceDayId, seatIds } = await seedDynamicLimitWorld(db);

    const limits = await getLimits(db);
    expect(limits.ticketsPerDay).toBe(8);
    expect(limits.holdMinutes).toBe(15);

    const before = Date.now();
    const ok8 = await holdSeats(db, {
      userId: 'u-lim', raceDayId, seatIds: seatIds.slice(0, 8), locale: 'en',
    });
    expect(ok8.ok).toBe(true);
    if (!ok8.ok) return;
    const heldMs = ok8.value.expiresAt.getTime() - before;
    expect(heldMs).toBeGreaterThan(14 * 60_000);
    expect(heldMs).toBeLessThan(16 * 60_000);

    const fail9 = await holdSeats(db, {
      userId: 'u-lim', raceDayId, seatIds: seatIds.slice(0, 9), locale: 'en',
    });
    expect(fail9).toEqual({ ok: false, error: { code: 'INVALID_SELECTION' } });

    await db.execute(sql`UPDATE seat_claims SET state = 'sold', expires_at = NULL WHERE order_id = ${ok8.value.orderId}`);
    await db.execute(sql`UPDATE orders SET status = 'paid' WHERE id = ${ok8.value.orderId}`);
    expect(
      await holdSeats(db, { userId: 'u-lim', raceDayId, seatIds: [seatIds[8]!], locale: 'en' }),
    ).toEqual({ ok: false, error: { code: 'LIMIT_EXCEEDED', limit: 8, have: 8 } });
  });
});
