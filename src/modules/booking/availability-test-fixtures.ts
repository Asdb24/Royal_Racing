import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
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
import { buildStandSeats } from './layout';
import type { StandCode } from './types';

export interface MiniVenueDay {
  venueId: number;
  raceDayId: number;
  slug: string;
  stands: Map<StandCode, { standId: number; seatIds: number[]; byLabel: Map<string, number> }>;
}

async function insertStandWithSeats(
  db: Db,
  venueId: number,
  raceDayId: number,
  def: { code: StandCode; kind: 'reserved' | 'general'; capacity: number; price: number },
) {
  const [stand] = await db
    .insert(stands)
    .values({
      venueId,
      code: def.code,
      kind: def.kind,
      capacity: def.capacity,
      covered: def.code === 'main' || def.code === 'finish',
      trackView: def.code,
    })
    .returning();
  await db.insert(raceDayStands).values({
    raceDayId,
    standId: stand!.id,
    venueId,
    priceMinor: def.price,
    currency: 'JPY',
  });
  const inserted = await db
    .insert(seats)
    .values(
      buildStandSeats({ kind: def.kind, capacity: def.capacity }).map((s) => ({
        standId: stand!.id,
        ...s,
      })),
    )
    .returning({ id: seats.id, row: seats.row, number: seats.number });
  return {
    standId: stand!.id,
    seatIds: inserted.map((r) => r.id),
    byLabel: new Map(inserted.map((r) => [`${r.row}${r.number}`, r.id])),
  };
}

export async function seedTokyoStandDay(
  db: Db,
  defs: ReadonlyArray<{ code: StandCode; kind: 'reserved' | 'general'; capacity: number; price: number }>,
): Promise<MiniVenueDay> {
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
  const [day] = await db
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

  const standMap = new Map<StandCode, { standId: number; seatIds: number[]; byLabel: Map<string, number> }>();
  for (const def of defs) {
    standMap.set(def.code, await insertStandWithSeats(db, venue!.id, day!.id, def));
  }
  return { venueId: venue!.id, raceDayId: day!.id, slug: day!.slug, stands: standMap };
}

export async function seedClaimOrder(
  db: Db,
  input: {
    userId: string;
    raceDayId: number;
    code: string;
    status: 'pending' | 'paid' | 'expired' | 'cancelled';
    seatIds: readonly number[];
    state: 'held' | 'sold';
    expiresAt: Date | null;
    totalMinor?: number;
  },
) {
  await db
    .insert(users)
    .values({ id: input.userId, name: input.userId, email: `${input.userId}@example.com`, emailVerified: true })
    .onConflictDoNothing();
  const [order] = await db
    .insert(orders)
    .values({
      code: input.code,
      userId: input.userId,
      raceDayId: input.raceDayId,
      status: input.status,
      currency: 'JPY',
      totalMinor: input.totalMinor ?? 30000,
      locale: 'en',
      expiresAt: input.expiresAt ?? new Date(),
    })
    .returning();
  if (input.seatIds.length > 0) {
    await db.insert(seatClaims).values(
      input.seatIds.map((seatId) => ({
        raceDayId: input.raceDayId,
        seatId,
        userId: input.userId,
        orderId: order!.id,
        state: input.state,
        expiresAt: input.expiresAt,
      })),
    );
  }
  return order!;
}

export async function countSql(db: Db, query: ReturnType<typeof sql>): Promise<number> {
  const rows = await queryRows<{ c: number }>(db, query);
  return Number(rows[0]!.c);
}
