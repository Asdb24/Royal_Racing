import crypto from 'node:crypto';
import type pg from 'pg';
import { withdrawResaleListing } from '../../src/modules/resale';
import type { openPayDb } from '../checkout-support';
import { clearResaleDays } from './resale-day-reset';
import { buyPaidOrder, seedHeldListing, seedSellerListing, seedSoldListing, type DayInfo } from './resale-orders';

type PayDb = Awaited<ReturnType<typeof openPayDb>>;

export const RESALE_BUYER_DAYS = ['kyoto-2027-10-02', 'kyoto-2027-10-03', 'kyoto-2027-10-11'] as const;

/** The accessibility spec runs beside the one above, so it has race days of its own. */
export const RESALE_BUYER_A11Y_DAYS = {
  en: 'kyoto-2027-10-17',
  ja: 'kyoto-2027-10-23',
  vi: 'kyoto-2027-10-24',
  reflow: 'kyoto-2027-10-30',
} as const;

type ResaleBuyerDay =
  | (typeof RESALE_BUYER_DAYS)[number]
  | (typeof RESALE_BUYER_A11Y_DAYS)[keyof typeof RESALE_BUYER_A11Y_DAYS];

const CODE_LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function randomOrderCode(): string {
  return `RR${Array.from({ length: 8 }, () => CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)]).join('')}`;
}

export interface LoadedResaleDay extends DayInfo {
  slug: string;
}

export async function loadResaleDay(
  pool: pg.Pool,
  slug: ResaleBuyerDay,
  preferredStand?: 'main' | 'finish' | 'bend',
): Promise<LoadedResaleDay> {
  const dayRes = await pool.query<{
    day_id: number;
    venue_id: number;
    currency: 'USD' | 'JPY';
    stand_id: number;
    price_minor: number;
  }>(
    `SELECT rd.id AS day_id, rd.venue_id, v.currency, st.id AS stand_id, rds.price_minor
     FROM race_days rd
     JOIN venues v ON v.id = rd.venue_id
     JOIN race_day_stands rds ON rds.race_day_id = rd.id
     JOIN stands st ON st.id = rds.stand_id
     WHERE rd.slug = $1
       AND st.kind = 'reserved'
       AND ($2::text IS NULL OR st.code::text = $2::text)
     ORDER BY CASE WHEN st.code = 'main' THEN 0 ELSE 1 END, st.id ASC
     LIMIT 1`,
    [slug, preferredStand ?? null],
  );
  const row = dayRes.rows[0];
  if (!row) throw new Error(`Missing reserved stand on ${slug}`);
  const seatsRes = await pool.query<{ id: number }>(
    `SELECT id FROM seats WHERE stand_id = $1 AND type = 'standard' ORDER BY id ASC LIMIT 30`,
    [row.stand_id],
  );
  if (seatsRes.rows.length < 3) throw new Error(`Not enough seats on ${slug}`);
  return {
    raceDayId: Number(row.day_id),
    venueId: Number(row.venue_id),
    slug,
    currency: row.currency,
    standId: Number(row.stand_id),
    priceMinor: Number(row.price_minor),
    seatIds: seatsRes.rows.map((s) => Number(s.id)),
  };
}

/** Frees the seats of the race days that one spec file owns. */
export async function resetResaleBuyerDays(pool: pg.Pool, slugs: readonly ResaleBuyerDay[]): Promise<void> {
  const days = await pool.query<{ id: number }>('SELECT id FROM race_days WHERE slug = ANY($1::text[])', [slugs]);
  await clearResaleDays(pool, days.rows.map((row) => Number(row.id)));
}

export async function createDbSeller(pool: pg.Pool, prefix = 'resale-seller'): Promise<string> {
  const id = `${prefix}-${crypto.randomBytes(6).toString('hex')}`;
  await pool.query(
    `INSERT INTO users (id, name, email, email_verified, role, locale, is_demo)
     VALUES ($1, 'Seller One', $2, true, 'customer', 'en', false)`,
    [id, `${id}@royal-test.example`],
  );
  return id;
}

export interface SeededListing {
  listingId: number;
  askPriceMinor: number;
}

/** Buys a seat and lists it through the same modules the site uses, so invoices and payments are real. */
export async function seedResaleListing(
  { pool, db }: PayDb,
  opts: {
    day: LoadedResaleDay;
    sellerId: string;
    seatIndex: number;
    askPriceMinor?: number;
    status?: 'listed' | 'held' | 'sold' | 'withdrawn';
    listedMinutesAgo?: number;
  },
): Promise<SeededListing> {
  const { day, sellerId, status = 'listed' } = opts;
  const seatId = day.seatIds[opts.seatIndex];
  if (!seatId) throw new Error(`No seat at index ${opts.seatIndex}`);
  const askPriceMinor = opts.askPriceMinor ?? day.priceMinor;
  const order = await buyPaidOrder(pool, db, sellerId, day, [seatId]);
  const ticketCode = order.ticketCodes[0]!;

  if (status === 'held' || status === 'sold') {
    const buyerId = await createDbSeller(pool, 'resale-holder');
    const seed = status === 'held' ? seedHeldListing : seedSoldListing;
    const { listingId } = await seed(pool, db, sellerId, buyerId, ticketCode, askPriceMinor);
    return { listingId, askPriceMinor };
  }

  const listingId = await seedSellerListing(db, sellerId, ticketCode, askPriceMinor);
  if (status === 'withdrawn') {
    const res = await withdrawResaleListing(db, { actorId: sellerId, listingId });
    if (!res.ok) throw new Error(`withdrawResaleListing failed: ${res.error}`);
  }
  if (opts.listedMinutesAgo) {
    await pool.query('UPDATE resale_listings SET listed_at = listed_at - make_interval(mins => $2) WHERE id = $1', [
      listingId, opts.listedMinutesAgo,
    ]);
  }
  return { listingId, askPriceMinor };
}
