import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { getLimits, type Currency, type StandCode, type StandKind } from '@/modules/booking';
import { loadPrimaryRaceNames } from '@/modules/invoicing';
import type { ResaleFilterOptions, ResaleListingStatus, SellerResaleListing } from './types';

export async function listUserResaleListings(db: Db, userId: string): Promise<SellerResaleListing[]> {
  if (!userId) return [];
  const [userRow] = await queryRows<{ is_demo: boolean }>(
    db,
    sql`SELECT is_demo FROM users WHERE id = ${userId}`,
  );
  if (!userRow) return [];
  const rows = await queryRows<{
    id: number; ticket_code: string; race_day_slug: string; on_date: string;
    venue_name_en: string; venue_name_ja: string | null; stand_code: StandCode; stand_kind: StandKind;
    seat_row: string; seat_number: number; original_price_minor: number; ask_price_minor: number;
    currency: Currency; status: ResaleListingStatus; hold_expires_at: Date | string | null;
    listed_at: Date | string; sold_at: Date | string | null; resolved_at: Date | string | null;
  }>(
    db,
    sql`
      SELECT
        rl.id, t.code AS ticket_code, rd.slug AS race_day_slug, rd.on_date::text AS on_date,
        v.name_en AS venue_name_en, v.name_ja AS venue_name_ja, st.code AS stand_code, st.kind AS stand_kind,
        s.row AS seat_row, s.number AS seat_number, rl.original_price_minor, rl.ask_price_minor,
        rl.currency, rl.status, rl.hold_expires_at, rl.listed_at, rl.sold_at, rl.resolved_at
      FROM resale_listings rl
      JOIN tickets t ON t.id = rl.ticket_id
      JOIN race_days rd ON rd.id = rl.race_day_id
      JOIN venues v ON v.id = rd.venue_id
      JOIN stands st ON st.id = rl.stand_id
      JOIN seats s ON s.id = rl.seat_id
      WHERE rl.seller_user_id = ${userId} AND rl.is_demo = ${Boolean(userRow.is_demo)}
      ORDER BY rl.listed_at DESC, rl.id DESC
    `,
  );
  return rows.map((r) => ({
    id: Number(r.id), ticketCode: r.ticket_code, raceDaySlug: r.race_day_slug, onDate: r.on_date,
    venueNameEn: r.venue_name_en, venueNameJa: r.venue_name_ja, standCode: r.stand_code,
    seatLabel: r.stand_kind === 'reserved' ? `${r.seat_row}${Number(r.seat_number)}` : null,
    originalPriceMinor: Number(r.original_price_minor), askPriceMinor: Number(r.ask_price_minor),
    currency: r.currency, status: r.status,
    holdExpiresAt: r.hold_expires_at ? new Date(r.hold_expires_at) : null,
    listedAt: new Date(r.listed_at), soldAt: r.sold_at ? new Date(r.sold_at) : null,
    resolvedAt: r.resolved_at ? new Date(r.resolved_at) : null,
  }));
}

export async function listResaleFilterOptions(
  db: Db,
  opts: { viewerIsDemo?: boolean } = {},
): Promise<ResaleFilterOptions> {
  const limits = await getLimits(db);
  const viewerIsDemo = opts.viewerIsDemo === true;
  const rows = await queryRows<{
    race_day_id: number; race_day_slug: string; on_date: string; venue_name_en: string; venue_name_ja: string | null;
    stand_id: number; stand_code: StandCode; stand_kind: StandKind;
  }>(
    db,
    sql`
      SELECT DISTINCT rd.id AS race_day_id, rd.slug AS race_day_slug, rd.on_date::text AS on_date,
        v.name_en AS venue_name_en, v.name_ja AS venue_name_ja,
        st.id AS stand_id, st.code AS stand_code, st.kind AS stand_kind
      FROM resale_listings rl
      JOIN race_days rd ON rd.id = rl.race_day_id
      JOIN tickets t ON t.id = rl.ticket_id
      JOIN venues v ON v.id = rd.venue_id
      JOIN stands st ON st.id = rl.stand_id
      WHERE rl.status = 'listed' AND rl.is_demo = ${viewerIsDemo}
        AND rd.status = 'on_sale'
        AND rd.first_race_at - make_interval(mins => ${limits.salesCloseMinutes}) > clock_timestamp()
        AND t.status = 'valid'
      ORDER BY rd.on_date::text ASC, rd.id ASC, st.id ASC
    `,
  );
  const dayIds = [...new Set(rows.map((r) => Number(r.race_day_id)))];
  const raceNames = await loadPrimaryRaceNames(db, dayIds);
  const dayMap = new Map<number, ResaleFilterOptions['raceDays'][number]>();
  for (const r of rows) {
    const dayId = Number(r.race_day_id);
    if (!dayMap.has(dayId)) {
      const pr = raceNames.get(dayId);
      dayMap.set(dayId, {
        id: dayId, slug: r.race_day_slug, onDate: r.on_date,
        venueNameEn: r.venue_name_en, venueNameJa: r.venue_name_ja,
        raceNameEn: pr?.nameEn ?? r.venue_name_en, raceNameJa: pr?.nameJa ?? r.venue_name_ja,
      });
    }
  }
  return {
    raceDays: [...dayMap.values()],
    stands: rows.map((r) => ({ id: Number(r.stand_id), raceDayId: Number(r.race_day_id), code: r.stand_code, kind: r.stand_kind })),
  };
}
