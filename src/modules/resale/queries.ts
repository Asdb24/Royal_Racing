import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows, type Db } from '@/db/client';
import { isPgId, MAX_PG_INT4 } from '@/db/int4';
import { getLimits, type Currency, type StandCode, type StandKind } from '@/modules/booking';
import { loadPrimaryRaceNames, type PrimaryRaceName } from '@/modules/invoicing';
import { listResaleFilterOptions, listUserResaleListings } from './queries-account';
import type { PublicResaleFilter, PublicResaleListing, PublicResalePage, ResaleSort } from './types';

export { listResaleFilterOptions, listUserResaleListings };

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

const cursorInt = z.number().int().positive().max(MAX_PG_INT4);
// PostgreSQL has no year 0000.
const cursorTime = z.iso.datetime({ precision: 3 }).refine((value) => !value.startsWith('0000'));

const cursorSchema = z.discriminatedUnion('sort', [
  z.object({
    sort: z.literal('price_asc'), currency: z.enum(['USD', 'JPY']),
    askPriceMinor: cursorInt, id: cursorInt,
  }),
  z.object({ sort: z.literal('recent'), listedAt: cursorTime, id: cursorInt }),
]);

type ResaleCursor = z.infer<typeof cursorSchema>;

export const encodeResaleCursor = (cursor: ResaleCursor) => Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');

function decodeCursor(raw: string | null | undefined, sort: ResaleSort): ResaleCursor | null {
  if (!raw || raw.length > 256) return null;
  try {
    const parsed = cursorSchema.safeParse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
    if (!parsed.success || parsed.data.sort !== sort) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

interface RawPublicRow {
  id: number; race_day_id: number; race_day_slug: string; on_date: string; first_race_at: Date | string;
  venue_name_en: string; venue_name_ja: string | null; venue_timezone: string;
  stand_id: number; stand_code: StandCode; stand_kind: StandKind; seat_row: string; seat_number: number;
  original_price_minor: number; ask_price_minor: number; currency: Currency;
  status: 'listed' | 'held'; hold_expires_at: Date | string | null; listed_at: Date | string;
}

function mapPublicRow(r: RawPublicRow, primaryRace: PrimaryRaceName | undefined, salesCloseMinutes: number): PublicResaleListing {
  const firstRaceAt = new Date(r.first_race_at);
  return {
    id: Number(r.id), raceDayId: Number(r.race_day_id), raceDaySlug: r.race_day_slug, onDate: r.on_date,
    firstRaceAt, salesCloseAt: new Date(firstRaceAt.getTime() - salesCloseMinutes * 60_000),
    venueNameEn: r.venue_name_en, venueNameJa: r.venue_name_ja, venueTimezone: r.venue_timezone,
    raceNameEn: primaryRace?.nameEn ?? r.venue_name_en, raceNameJa: primaryRace?.nameJa ?? r.venue_name_ja,
    standId: Number(r.stand_id), standCode: r.stand_code, standKind: r.stand_kind,
    seatLabel: r.stand_kind === 'reserved' ? `${r.seat_row}${Number(r.seat_number)}` : null,
    originalPriceMinor: Number(r.original_price_minor), askPriceMinor: Number(r.ask_price_minor),
    currency: r.currency, status: r.status,
    holdExpiresAt: r.hold_expires_at ? new Date(r.hold_expires_at) : null,
    listedAt: new Date(r.listed_at),
  };
}

function buildCursorClause(cursor: ResaleCursor | null): SQL {
  if (!cursor) return sql``;
  return cursor.sort === 'price_asc'
    ? sql`AND (rl.currency, rl.ask_price_minor, rl.id) > (${cursor.currency}::currency, ${cursor.askPriceMinor}::int, ${cursor.id}::int)`
    : sql`AND (rl.listed_at, rl.id) < (${cursor.listedAt}::timestamptz(3), ${cursor.id}::int)`;
}

export function buildPublicResaleSelectSql(filters: PublicResaleFilter, salesCloseMinutes: number): SQL {
  const sort: ResaleSort = filters.sort === 'recent' ? 'recent' : 'price_asc';
  const rawLimit = Number.isInteger(filters.limit) ? filters.limit! : DEFAULT_LIMIT;
  const limit = Math.max(1, Math.min(rawLimit, MAX_LIMIT));
  const viewerIsDemo = filters.viewerIsDemo === true;
  const decoded = decodeCursor(filters.cursor, sort);
  const currencyFilter = filters.currency === 'USD' || filters.currency === 'JPY' ? filters.currency : null;
  const cursor = decoded && decoded.sort === 'price_asc' && currencyFilter && decoded.currency !== currencyFilter ? null : decoded;
  const dayClause = filters.raceDayId !== undefined && isPgId(filters.raceDayId) ? sql`AND rl.race_day_id = ${filters.raceDayId}` : sql``;
  const standClause = filters.standId !== undefined && isPgId(filters.standId) ? sql`AND rl.stand_id = ${filters.standId}` : sql``;
  const currencyClause = currencyFilter ? sql`AND rl.currency = ${currencyFilter}::currency` : sql``;
  // Yen and cents cannot be compared, so prices are ranked inside each currency.
  const orderBy = sort === 'price_asc'
    ? sql`ORDER BY rl.currency ASC, rl.ask_price_minor ASC, rl.id ASC`
    : sql`ORDER BY rl.listed_at DESC, rl.id DESC`;

  return sql`
    SELECT rl.id, rl.race_day_id, rd.slug AS race_day_slug, rd.on_date::text AS on_date, rd.first_race_at,
      v.name_en AS venue_name_en, v.name_ja AS venue_name_ja, v.timezone AS venue_timezone,
      rl.stand_id, st.code AS stand_code, st.kind AS stand_kind, s.row AS seat_row, s.number AS seat_number,
      rl.original_price_minor, rl.ask_price_minor, rl.currency, rl.status, rl.hold_expires_at, rl.listed_at
    FROM resale_listings rl
    JOIN race_days rd ON rd.id = rl.race_day_id JOIN tickets t ON t.id = rl.ticket_id
    JOIN venues v ON v.id = rd.venue_id JOIN stands st ON st.id = rl.stand_id JOIN seats s ON s.id = rl.seat_id
    WHERE rl.status = 'listed' AND rl.is_demo = ${viewerIsDemo} AND rd.status = 'on_sale'
      AND rd.first_race_at - make_interval(mins => ${salesCloseMinutes}) > clock_timestamp()
      AND t.status = 'valid' ${dayClause} ${standClause} ${currencyClause} ${buildCursorClause(cursor)}
    ${orderBy} LIMIT ${limit + 1}
  `;
}

export async function listPublicResaleListings(db: Db, filters: PublicResaleFilter = {}): Promise<PublicResalePage> {
  const sort: ResaleSort = filters.sort === 'recent' ? 'recent' : 'price_asc';
  const rawLimit = Number.isInteger(filters.limit) ? filters.limit! : DEFAULT_LIMIT;
  const limit = Math.max(1, Math.min(rawLimit, MAX_LIMIT));
  const limits = await getLimits(db);
  const rows = await queryRows<RawPublicRow>(db, buildPublicResaleSelectSql(filters, limits.salesCloseMinutes));
  const hasMore = rows.length > limit;
  const slice = hasMore ? rows.slice(0, limit) : rows;
  const raceNames = await loadPrimaryRaceNames(db, slice.map((r) => Number(r.race_day_id)));
  const items = slice.map((r) => mapPublicRow(r, raceNames.get(Number(r.race_day_id)), limits.salesCloseMinutes));
  const last = items[items.length - 1];
  const nextCursor = hasMore && last
    ? encodeResaleCursor(sort === 'price_asc' ? { sort, currency: last.currency, askPriceMinor: last.askPriceMinor, id: last.id } : { sort, listedAt: last.listedAt.toISOString(), id: last.id })
    : null;
  return { items, nextCursor };
}

export async function getPublicResaleListing(db: Db, listingId: number, opts: { viewerIsDemo?: boolean } = {}): Promise<PublicResaleListing | null> {
  if (!isPgId(listingId)) return null;
  const limits = await getLimits(db);
  const [row] = await queryRows<RawPublicRow>(
    db,
    sql`
      SELECT rl.id, rl.race_day_id, rd.slug AS race_day_slug, rd.on_date::text AS on_date, rd.first_race_at,
        v.name_en AS venue_name_en, v.name_ja AS venue_name_ja, v.timezone AS venue_timezone,
        rl.stand_id, st.code AS stand_code, st.kind AS stand_kind, s.row AS seat_row, s.number AS seat_number,
        rl.original_price_minor, rl.ask_price_minor, rl.currency, rl.status, rl.hold_expires_at, rl.listed_at
      FROM resale_listings rl
      JOIN race_days rd ON rd.id = rl.race_day_id JOIN tickets t ON t.id = rl.ticket_id
      JOIN venues v ON v.id = rd.venue_id JOIN stands st ON st.id = rl.stand_id JOIN seats s ON s.id = rl.seat_id
      WHERE rl.id = ${listingId} AND rl.status IN ('listed', 'held') AND rl.is_demo = ${opts.viewerIsDemo === true}
        AND rd.status = 'on_sale' AND rd.first_race_at - make_interval(mins => ${limits.salesCloseMinutes}) > clock_timestamp() AND t.status = 'valid'
    `,
  );
  if (!row) return null;
  const raceNames = await loadPrimaryRaceNames(db, [Number(row.race_day_id)]);
  return mapPublicRow(row, raceNames.get(Number(row.race_day_id)), limits.salesCloseMinutes);
}
