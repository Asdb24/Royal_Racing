import { eq, inArray } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { orders, raceDays, resaleListings, venues } from '@/db/schema';
import { loadPrimaryRaceNames } from '@/modules/invoicing';
import { listUserResaleListings, type SellerResaleListing } from '@/modules/resale';

export interface AccountResaleListingItem extends SellerResaleListing {
  raceDayId: number;
  sellerOrderCode: string;
  raceNameEn: string;
  raceNameJa: string | null;
  venueTimezone: string;
  venueDirection: 'left' | 'right' | 'straight';
}

export async function loadAccountResaleListings(
  database: Db,
  userId: string,
): Promise<AccountResaleListingItem[]> {
  const listings = await listUserResaleListings(database, userId);
  if (listings.length === 0) return [];
  const listingIds = listings.map((item) => item.id);
  const metaRows = await database
    .select({
      id: resaleListings.id,
      raceDayId: resaleListings.raceDayId,
      sellerOrderCode: orders.code,
      venueTimezone: venues.timezone,
      venueDirection: venues.direction,
    })
    .from(resaleListings)
    .innerJoin(orders, eq(orders.id, resaleListings.sellerOrderId))
    .innerJoin(raceDays, eq(raceDays.id, resaleListings.raceDayId))
    .innerJoin(venues, eq(venues.id, raceDays.venueId))
    .where(inArray(resaleListings.id, listingIds));

  const dayIds = [...new Set(metaRows.map((row) => row.raceDayId))];
  const raceNames = await loadPrimaryRaceNames(database, dayIds);
  const metaById = new Map(metaRows.map((row) => [row.id, row]));

  return listings.map((item) => {
    const meta = metaById.get(item.id);
    const primary = meta ? raceNames.get(meta.raceDayId) : undefined;
    return {
      ...item,
      raceDayId: meta?.raceDayId ?? 0,
      sellerOrderCode: meta?.sellerOrderCode ?? '',
      venueTimezone: meta?.venueTimezone ?? 'Asia/Tokyo',
      venueDirection: meta?.venueDirection ?? 'left',
      raceNameEn: primary?.nameEn ?? item.venueNameEn,
      raceNameJa: primary?.nameJa ?? item.venueNameJa,
    };
  });
}
