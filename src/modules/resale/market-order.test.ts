import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { queryRows, type Db } from '@/db/client';
import { raceDays, stands, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { createResaleListing, listPublicResaleListings } from './index';
import { buildPublicResaleSelectSql, encodeResaleCursor } from './queries';
import { buyReservedTicket, seedResaleWorld } from './resale-test-fixtures';
import type { PublicResaleFilter, ResaleSort } from './types';

let db: Db;
let ids: number[];

async function readAllPages(sort: ResaleSort): Promise<number[]> {
  const seen: number[] = [];
  let cursor: string | null = null;
  do {
    const page = await listPublicResaleListings(db, { sort, limit: 1, cursor });
    seen.push(...page.items.map((item) => item.id));
    cursor = page.nextCursor;
  } while (cursor && seen.length < 20);
  return seen;
}

interface PlanNode {
  'Node Type': string;
  'Relation Name'?: string;
  'Index Name'?: string;
  'Index Cond'?: string;
  Plans?: PlanNode[];
}

interface ExplainCase {
  filter: PublicResaleFilter;
  expectedIndex: string;
  expectedCondTokens?: readonly string[];
}

function hasSortNode(node: PlanNode): boolean {
  if (node['Node Type'] === 'Sort') return true;
  return (node.Plans ?? []).some(hasSortNode);
}

function collectListingNodes(node: PlanNode, out: PlanNode[] = []): PlanNode[] {
  if (node['Relation Name'] === 'resale_listings' || node['Node Type'] === 'Bitmap Index Scan') {
    out.push(node);
  }
  for (const child of node.Plans ?? []) collectListingNodes(child, out);
  return out;
}

function buildExplainCases(
  jp: { dayId: number; standId: number },
  midPrice: { id: number; ask_price_minor: number },
  midRecent: { id: number; listed_at: Date | string },
): ExplainCase[] {
  const priceCursor = encodeResaleCursor({
    sort: 'price_asc',
    currency: 'JPY',
    askPriceMinor: Number(midPrice.ask_price_minor),
    id: Number(midPrice.id),
  });
  const recentCursor = encodeResaleCursor({
    sort: 'recent',
    listedAt: new Date(midRecent.listed_at).toISOString(),
    id: Number(midRecent.id),
  });
  const priceCond = ['ask_price_minor', 'id'] as const;
  const recentCond = ['listed_at', 'id'] as const;
  return [
    { filter: { sort: 'price_asc', limit: 20 }, expectedIndex: 'resale_listings_public_browse_idx' },
    { filter: { sort: 'price_asc', currency: 'JPY', limit: 20 }, expectedIndex: 'resale_listings_public_browse_idx' },
    { filter: { sort: 'price_asc', raceDayId: jp.dayId, standId: jp.standId, limit: 20 }, expectedIndex: 'resale_listings_public_day_stand_idx', expectedCondTokens: ['race_day_id', 'stand_id'] },
    { filter: { sort: 'recent', limit: 20 }, expectedIndex: 'resale_listings_public_recent_idx' },
    { filter: { sort: 'recent', currency: 'USD', limit: 20 }, expectedIndex: 'resale_listings_public_recent_currency_idx' },
    { filter: { sort: 'price_asc', cursor: priceCursor, limit: 20 }, expectedIndex: 'resale_listings_public_browse_idx', expectedCondTokens: priceCond },
    { filter: { sort: 'price_asc', currency: 'JPY', cursor: priceCursor, limit: 20 }, expectedIndex: 'resale_listings_public_browse_idx', expectedCondTokens: priceCond },
    { filter: { sort: 'recent', cursor: recentCursor, limit: 20 }, expectedIndex: 'resale_listings_public_recent_idx', expectedCondTokens: recentCond },
    { filter: { sort: 'recent', currency: 'USD', cursor: recentCursor, limit: 20 }, expectedIndex: 'resale_listings_public_recent_currency_idx', expectedCondTokens: recentCond },
  ];
}

async function assertExplainPlan(target: Db, explainCase: ExplainCase): Promise<void> {
  const rows = await queryRows<{ 'QUERY PLAN': Array<{ Plan: PlanNode }> }>(
    target, sql`EXPLAIN (FORMAT JSON) ${buildPublicResaleSelectSql(explainCase.filter, 30)}`,
  );
  const raw = rows[0]!['QUERY PLAN'];
  const root = (typeof raw === 'string' ? (JSON.parse(raw) as Array<{ Plan: PlanNode }>) : raw)[0]!.Plan;
  const listingNodes = collectListingNodes(root);
  expect(JSON.stringify(root)).not.toContain('date_trunc');
  expect(hasSortNode(root), `Unexpected Sort node in plan: ${JSON.stringify(root)}`).toBe(false);
  expect(listingNodes.filter((n) => n['Relation Name'] === 'resale_listings' && n['Node Type'] === 'Seq Scan')).toHaveLength(0);
  const matched = listingNodes.find(
    (n) =>
      n['Relation Name'] === 'resale_listings' &&
      (n['Node Type'] === 'Index Scan' || n['Node Type'] === 'Index Only Scan') &&
      n['Index Name'] === explainCase.expectedIndex,
  );
  expect(matched, `Expected Index Scan or Index Only Scan on ${explainCase.expectedIndex}, got ${JSON.stringify(listingNodes)}`).toBeDefined();
  for (const token of explainCase.expectedCondTokens ?? []) {
    expect(matched?.['Index Cond'] ?? '', `Expected Index Cond to include ${token}, got ${JSON.stringify(matched)}`).toContain(token);
  }
}

async function insertBulkStandDayBatch(
  target: Db,
  p: { sellerId: string; dayId: number; standId: number; currency: 'JPY' | 'USD'; codePrefix: string; dayChar: string; standChar: string; priceOffset: number; timeOffset: number; rowCount: number },
): Promise<void> {
  const orderCode = `RR${p.codePrefix}${p.dayChar}${p.standChar}2222`;
  const ticketPrefix = `T${p.codePrefix}${p.dayChar}${p.standChar}`;
  await target.execute(sql`
    WITH ord AS (
      INSERT INTO orders (code, user_id, race_day_id, status, currency, total_minor, locale, expires_at, is_demo)
      VALUES (${orderCode}, ${p.sellerId}, ${p.dayId}, 'paid'::order_status, ${p.currency}::currency, 600000, 'en'::locale, clock_timestamp() + interval '1 day', false)
      RETURNING id
    ),
    ins_seats AS (
      INSERT INTO seats (stand_id, block, row, number, type)
      SELECT ${p.standId}, 1, ${`R${p.dayChar}`} || ((g - 1) / 20), ((g - 1) % 20) + 1, 'standard'::seat_type
      FROM generate_series(1, ${p.rowCount}::int) AS g
      RETURNING id, (row || ':' || lpad(number::text, 2, '0')) AS sort_key
    ),
    numbered_seats AS (SELECT id, row_number() OVER (ORDER BY sort_key) AS rn FROM ins_seats),
    ins_items AS (
      INSERT INTO order_items (order_id, race_day_id, seat_id, stand_id, price_minor, currency)
      SELECT (SELECT id FROM ord), ${p.dayId}, ns.id, ${p.standId}, 10000, ${p.currency}::currency FROM numbered_seats ns
      RETURNING id, seat_id
    ),
    ins_tickets AS (
      INSERT INTO tickets (code, order_id, order_item_id, race_day_id, seat_id, holder_id, status)
      SELECT ${ticketPrefix} || translate(lpad(ns.rn::text, 7, 'X'), '01', 'YZ'), (SELECT id FROM ord), ii.id, ${p.dayId}, ii.seat_id, ${p.sellerId}, 'valid'::ticket_status
      FROM ins_items ii JOIN numbered_seats ns ON ns.id = ii.seat_id
      RETURNING id, seat_id
    )
    INSERT INTO resale_listings (
      ticket_id, race_day_id, stand_id, seat_id, seller_order_id, seller_user_id,
      original_price_minor, ask_price_minor, currency, status, is_demo, listed_at
    )
    SELECT it.id, ${p.dayId}, ${p.standId}, it.seat_id, (SELECT id FROM ord), ${p.sellerId},
      10000, 1000 + ((ns.rn + ${p.priceOffset}) * 97) % 8500, ${p.currency}::currency,
      'listed'::resale_listing_status, false,
      ('2026-11-01T00:00:00.000Z'::timestamptz(3) + make_interval(secs => (ns.rn * 17 + ${p.timeOffset})))
    FROM ins_tickets it JOIN numbered_seats ns ON ns.id = it.seat_id
  `);
}

async function seedBulkVenue(
  target: Db,
  sellerId: string,
  venueId: number,
  currency: 'JPY' | 'USD',
  codePrefix: string,
  slugPrefix: string,
  offset: number,
): Promise<{ dayId: number; standId: number }> {
  const insertedStands = await target.insert(stands).values([
    { venueId, code: 'finish', kind: 'reserved', capacity: 240, covered: true, trackView: 'finish' },
    { venueId, code: 'main', kind: 'reserved', capacity: 60, covered: false, trackView: 'main' },
  ]).returning({ id: stands.id });
  const baseTime = new Date(Date.now() + 72 * 60 * 60_000);
  const insertedDays = await target.insert(raceDays).values([
    { slug: `${slugPrefix}-1`, venueId, onDate: '2027-08-01', firstRaceAt: baseTime, status: 'on_sale', dateStatus: 'confirmed' },
    { slug: `${slugPrefix}-2`, venueId, onDate: '2027-08-08', firstRaceAt: new Date(baseTime.getTime() + 86_400_000), status: 'on_sale', dateStatus: 'confirmed' },
  ]).returning({ id: raceDays.id });
  for (let di = 0; di < insertedDays.length; di++) {
    for (let si = 0; si < insertedStands.length; si++) {
      await insertBulkStandDayBatch(target, {
        sellerId, dayId: insertedDays[di]!.id, standId: insertedStands[si]!.id, currency, codePrefix,
        dayChar: di === 0 ? 'A' : 'B', standChar: si === 0 ? 'C' : 'D',
        priceOffset: offset + di * 13 + si * 7, timeOffset: offset + di * 1000 + si * 500,
        rowCount: di === 0 && si === 0 ? 240 : 60,
      });
    }
  }
  return { dayId: insertedDays[0]!.id, standId: insertedStands[0]!.id };
}

async function seedAndVerifyExplainPlans(target: Db): Promise<void> {
  const sellerId = 'u-pglite-idx';
  await target.insert(users).values({
    id: sellerId, name: 'Bulk Seller', email: 'bulk@example.com', emailVerified: true, role: 'customer', locale: 'en', isDemo: false,
  });
  const [jpVenue] = await target.insert(venues).values({
    slug: 'jp-bulk', nameEn: 'JP Bulk', nameJa: '東京', country: 'JP', region: 'Tokyo',
    timezone: 'Asia/Tokyo', lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left',
    disciplines: ['gallop'], organiser: 'JRA', status: 'active', circumferenceM: 2083, sourceUrl: 'https://japanracing.jp/bulk',
  }).returning();
  const [usVenue] = await target.insert(venues).values({
    slug: 'us-bulk', nameEn: 'US Bulk', nameJa: null, country: 'US', region: 'Kentucky',
    timezone: 'America/New_York', lat: 38.2, lng: -85.77, surface: ['dirt'], direction: 'left',
    disciplines: ['gallop'], organiser: 'US', status: 'active', circumferenceM: 1609, sourceUrl: 'https://churchilldowns.com/bulk',
  }).returning();
  const jp = await seedBulkVenue(target, sellerId, jpVenue!.id, 'JPY', 'JJ', 'jp-bulk', 0);
  await seedBulkVenue(target, sellerId, usVenue!.id, 'USD', 'UU', 'us-bulk', 5000);
  await target.execute(sql`ANALYZE resale_listings, race_days, tickets, venues, stands, seats`);
  const [midPrice] = await queryRows<{ id: number; ask_price_minor: number }>(
    target, sql`SELECT id, ask_price_minor FROM resale_listings WHERE currency = 'JPY' ORDER BY ask_price_minor ASC, id ASC OFFSET 100 LIMIT 1`,
  );
  const [midRecent] = await queryRows<{ id: number; listed_at: Date | string }>(
    target, sql`SELECT id, listed_at FROM resale_listings ORDER BY listed_at DESC, id DESC OFFSET 100 LIMIT 1`,
  );
  const cases = buildExplainCases(jp, midPrice!, midRecent!);
  for (const explainCase of cases) {
    await assertExplainPlan(target, explainCase);
  }
}

beforeEach(async () => {
  db = await createTestDb();
  const fx = await seedResaleWorld(db);
  const bought = await buyReservedTicket(db, {
    userId: fx.seller, raceDayId: fx.raceDayId, seatIds: fx.finishSeats.slice(0, 4),
  });
  ids = [];
  for (const ticketCode of bought.ticketCodes) {
    const listed = await createResaleListing(db, { actorId: fx.seller, ticketCode, askPriceMinor: 100 });
    if (!listed.ok) throw new Error(listed.error);
    ids.push(listed.value.id);
  }
});

describe('resale market order', () => {
  it('ranks prices inside each currency and never compares yen with cents', async () => {
    const [a, b, c, d] = ids as [number, number, number, number];
    const prices = [[a, 'JPY', 300], [b, 'USD', 900], [c, 'JPY', 200], [d, 'USD', 400]] as const;
    for (const [id, currency, price] of prices) {
      await db.execute(sql`
        UPDATE resale_listings SET currency = ${currency}::currency, ask_price_minor = ${price},
          original_price_minor = 1000 WHERE id = ${id}
      `);
    }
    expect(await readAllPages('price_asc')).toEqual([d, b, c, a]);
    expect((await listPublicResaleListings(db, { sort: 'price_asc', currency: 'USD' })).items.map((x) => x.id)).toEqual([d, b]);
    expect((await listPublicResaleListings(db, { sort: 'price_asc', currency: 'JPY' })).items.map((x) => x.id)).toEqual([c, a]);
    const jpyCursor = encodeResaleCursor({ sort: 'price_asc', currency: 'JPY', askPriceMinor: 200, id: c });
    expect((await listPublicResaleListings(db, { sort: 'price_asc', currency: 'USD', cursor: jpyCursor })).items.map((x) => x.id)).toEqual([d, b]);
  });

  it('skips nothing when several tickets were listed within one millisecond', async () => {
    for (const [index, id] of ids.entries()) {
      const listedAt = `2026-10-01T00:00:00.1234${9 - index}Z`;
      await db.execute(sql`UPDATE resale_listings SET listed_at = ${listedAt}::timestamptz WHERE id = ${id}`);
    }
    expect((await readAllPages('recent')).sort((x, y) => x - y)).toEqual(ids);
  });

  it('uses public browse and recent indexes in PGlite EXPLAIN plans across 480+ rows', async () => {
    await seedAndVerifyExplainPlans(db);
  });

  it('starts from the first page when a price_asc cursor is passed to recent sort', async () => {
    const cursor = encodeResaleCursor({ sort: 'price_asc', currency: 'JPY', askPriceMinor: 999_999, id: 999_999 });
    expect((await listPublicResaleListings(db, { sort: 'recent', cursor })).items).toHaveLength(ids.length);
  });

  it('starts from the first page when a recent cursor is passed to price_asc sort', async () => {
    const cursor = encodeResaleCursor({ sort: 'recent', listedAt: '2020-01-01T00:00:00.000Z', id: 1 });
    expect((await listPublicResaleListings(db, { sort: 'price_asc', cursor })).items).toHaveLength(ids.length);
  });

  it.each([
    ['price_asc', { sort: 'price_asc', currency: 'JPY', askPriceMinor: 9_999_999_999, id: 1 }],
    ['price_asc', { sort: 'price_asc', currency: 'JPY', askPriceMinor: 1, id: 9_999_999_999 }],
    ['recent', { sort: 'recent', listedAt: '+123456-01-01T00:00:00.000Z', id: 1 }],
    ['recent', { sort: 'recent', listedAt: 'Tue 2026', id: 1 }],
    ['recent', { sort: 'recent', listedAt: '0000-01-01T00:00:00.000Z', id: 1 }],
    ['recent', { sort: 'recent', listedAt: '2026-10-01T00:00:00.000Z', id: 9_999_999_999 }],
  ] as const)('starts from the first page when a %s cursor was tampered with', async (sort, forged) => {
    const cursor = Buffer.from(JSON.stringify(forged), 'utf8').toString('base64url');
    expect((await listPublicResaleListings(db, { sort, cursor })).items).toHaveLength(ids.length);
  });
});
