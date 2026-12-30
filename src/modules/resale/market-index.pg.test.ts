import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { queryRows, type Db } from '@/db/client';
import { raceDays, stands, users, venues } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { buildPublicResaleSelectSql, encodeResaleCursor } from './queries';
import type { PublicResaleFilter } from './types';

interface PlanNode {
  'Node Type': string;
  'Relation Name'?: string;
  'Index Name'?: string;
  'Index Cond'?: string;
  Plans?: PlanNode[];
}

interface SeedMeta {
  jpDayId: number;
  jpStandId: number;
  usDayId: number;
  usStandId: number;
  midPriceMinor: number;
  midPriceId: number;
  midListedAt: string;
  midRecentId: number;
}

let pgDb: PgTestDb | undefined;
let db: Db;
let meta: SeedMeta;

function hasSortNode(node: PlanNode): boolean {
  if (node['Node Type'] === 'Sort') return true;
  return (node.Plans ?? []).some(hasSortNode);
}

function collectListingPlanNodes(node: PlanNode, out: PlanNode[] = []): PlanNode[] {
  if (node['Relation Name'] === 'resale_listings') {
    out.push(node);
    for (const child of node.Plans ?? []) {
      if (child['Node Type'] === 'Bitmap Index Scan') out.push(child);
    }
  }
  for (const child of node.Plans ?? []) collectListingPlanNodes(child, out);
  return out;
}

async function explainPlan(filters: PublicResaleFilter) {
  const rows = await queryRows<{ 'QUERY PLAN': Array<{ Plan: PlanNode }> }>(
    db,
    sql`EXPLAIN (FORMAT JSON) ${buildPublicResaleSelectSql(filters, 30)}`,
  );
  const raw = rows[0]!['QUERY PLAN'];
  const parsed = typeof raw === 'string' ? (JSON.parse(raw) as Array<{ Plan: PlanNode }>) : raw;
  const root = parsed[0]!.Plan;
  return {
    root,
    planJson: JSON.stringify(root),
    listingNodes: collectListingPlanNodes(root),
  };
}

async function insertStandDayBatch(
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
      SELECT (SELECT id FROM ord), ${p.dayId}, ns.id, ${p.standId}, 10000, ${p.currency}::currency
      FROM numbered_seats ns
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
    SELECT
      it.id, ${p.dayId}, ${p.standId}, it.seat_id, (SELECT id FROM ord), ${p.sellerId},
      10000, 1000 + ((ns.rn + ${p.priceOffset}) * 97) % 8500, ${p.currency}::currency,
      'listed'::resale_listing_status, false,
      ('2026-11-01T00:00:00.000Z'::timestamptz(3) + make_interval(secs => (ns.rn * 17 + ${p.timeOffset})))
    FROM ins_tickets it JOIN numbered_seats ns ON ns.id = it.seat_id
  `);
}

async function seedVenueListings(
  target: Db,
  sellerId: string,
  venueId: number,
  currency: 'JPY' | 'USD',
  codePrefix: string,
  daySlugPrefix: string,
  dayOffset: number,
): Promise<{ dayId: number; standId: number }> {
  const insertedStands = await target.insert(stands).values([
    { venueId, code: 'finish', kind: 'reserved', capacity: 240, covered: true, trackView: 'finish' },
    { venueId, code: 'main', kind: 'reserved', capacity: 60, covered: false, trackView: 'main' },
  ]).returning({ id: stands.id });
  const baseTime = new Date(Date.now() + 72 * 60 * 60_000);
  const insertedDays = await target.insert(raceDays).values([
    { slug: `${daySlugPrefix}-1`, venueId, onDate: '2027-07-01', firstRaceAt: baseTime, status: 'on_sale', dateStatus: 'confirmed' },
    { slug: `${daySlugPrefix}-2`, venueId, onDate: '2027-07-08', firstRaceAt: new Date(baseTime.getTime() + 86_400_000), status: 'on_sale', dateStatus: 'confirmed' },
  ]).returning({ id: raceDays.id });
  for (let di = 0; di < insertedDays.length; di++) {
    for (let si = 0; si < insertedStands.length; si++) {
      await insertStandDayBatch(target, {
        sellerId, dayId: insertedDays[di]!.id, standId: insertedStands[si]!.id, currency, codePrefix,
        dayChar: di === 0 ? 'A' : 'B', standChar: si === 0 ? 'C' : 'D',
        priceOffset: dayOffset + di * 13 + si * 7, timeOffset: dayOffset + di * 1000 + si * 500,
        rowCount: di === 0 && si === 0 ? 240 : 60,
      });
    }
  }
  return { dayId: insertedDays[0]!.id, standId: insertedStands[0]!.id };
}

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
  const sellerId = 'u-idx-seller';
  await db.insert(users).values({
    id: sellerId, name: 'Index Seller', email: 'idx-seller@example.com', emailVerified: true, role: 'customer', locale: 'en', isDemo: false,
  });
  const [jpVenue] = await db.insert(venues).values({
    slug: 'jp-idx-venue', nameEn: 'JP Index Course', nameJa: '東京', country: 'JP', region: 'Tokyo',
    timezone: 'Asia/Tokyo', lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left',
    disciplines: ['gallop'], organiser: 'JRA', status: 'active', circumferenceM: 2083, sourceUrl: 'https://japanracing.jp/idx',
  }).returning();
  const [usVenue] = await db.insert(venues).values({
    slug: 'us-idx-venue', nameEn: 'US Index Course', nameJa: null, country: 'US', region: 'Kentucky',
    timezone: 'America/New_York', lat: 38.2, lng: -85.77, surface: ['dirt'], direction: 'left',
    disciplines: ['gallop'], organiser: 'US', status: 'active', circumferenceM: 1609, sourceUrl: 'https://churchilldowns.com/idx',
  }).returning();
  const jp = await seedVenueListings(db, sellerId, jpVenue!.id, 'JPY', 'JJ', 'jp-idx', 0);
  const us = await seedVenueListings(db, sellerId, usVenue!.id, 'USD', 'UU', 'us-idx', 5000);
  await db.execute(sql`ANALYZE resale_listings, race_days, tickets, venues, stands, seats`);
  const [midPrice] = await queryRows<{ id: number; ask_price_minor: number }>(
    db, sql`SELECT id, ask_price_minor FROM resale_listings WHERE currency = 'JPY' ORDER BY ask_price_minor ASC, id ASC OFFSET 100 LIMIT 1`,
  );
  const [midRecent] = await queryRows<{ id: number; listed_at: Date | string }>(
    db, sql`SELECT id, listed_at FROM resale_listings ORDER BY listed_at DESC, id DESC OFFSET 100 LIMIT 1`,
  );
  meta = {
    jpDayId: jp.dayId, jpStandId: jp.standId, usDayId: us.dayId, usStandId: us.standId,
    midPriceMinor: Number(midPrice!.ask_price_minor), midPriceId: Number(midPrice!.id),
    midListedAt: new Date(midRecent!.listed_at).toISOString(), midRecentId: Number(midRecent!.id),
  };
});

afterAll(async () => {
  if (pgDb) await pgDb.drop();
});

function expectIndexScan(
  plan: { root: PlanNode; planJson: string; listingNodes: PlanNode[] },
  indexName: string,
  expectedCondTokens: readonly string[] = [],
): void {
  expect(hasSortNode(plan.root), `Unexpected Sort node in plan: ${plan.planJson}`).toBe(false);
  expect(plan.listingNodes.length).toBeGreaterThan(0);
  for (const node of plan.listingNodes) {
    if (node['Relation Name'] === 'resale_listings') {
      expect(node['Node Type']).not.toBe('Seq Scan');
    }
  }
  const hit = plan.listingNodes.find(
    (n) =>
      n['Relation Name'] === 'resale_listings' &&
      (n['Node Type'] === 'Index Scan' || n['Node Type'] === 'Index Only Scan') &&
      n['Index Name'] === indexName,
  );
  expect(hit, `Expected Index Scan or Index Only Scan on ${indexName}, got ${JSON.stringify(plan.listingNodes)}`).toBeDefined();
  for (const token of expectedCondTokens) {
    expect(hit?.['Index Cond'] ?? '', `Expected Index Cond to include ${token}, got ${JSON.stringify(hit)}`).toContain(token);
  }
}

describe('resale public browse index plans (PostgreSQL)', () => {
  it('1. uses resale_listings_public_browse_idx for price_asc without currency', async () => {
    const plan = await explainPlan({ sort: 'price_asc', limit: 20 });
    expectIndexScan(plan, 'resale_listings_public_browse_idx');
  });

  it('2. uses resale_listings_public_browse_idx for price_asc filtered by JPY', async () => {
    const plan = await explainPlan({ sort: 'price_asc', currency: 'JPY', limit: 20 });
    expectIndexScan(plan, 'resale_listings_public_browse_idx');
  });

  it('3. uses resale_listings_public_day_stand_idx for price_asc with raceDayId and standId', async () => {
    const plan = await explainPlan({ sort: 'price_asc', raceDayId: meta.jpDayId, standId: meta.jpStandId, limit: 20 });
    expectIndexScan(plan, 'resale_listings_public_day_stand_idx', ['race_day_id', 'stand_id']);
  });

  it('4. uses resale_listings_public_recent_idx for recent without currency', async () => {
    const plan = await explainPlan({ sort: 'recent', limit: 20 });
    expectIndexScan(plan, 'resale_listings_public_recent_idx');
  });

  it('5. uses resale_listings_public_recent_currency_idx for recent filtered by USD', async () => {
    const plan = await explainPlan({ sort: 'recent', currency: 'USD', limit: 20 });
    expectIndexScan(plan, 'resale_listings_public_recent_currency_idx');
  });

  it('6. uses index scans with no date_trunc for cursor-paginated second pages', async () => {
    const priceCursor = encodeResaleCursor({ sort: 'price_asc', currency: 'JPY', askPriceMinor: meta.midPriceMinor, id: meta.midPriceId });
    const pricePlan = await explainPlan({ sort: 'price_asc', cursor: priceCursor, limit: 20 });
    expectIndexScan(pricePlan, 'resale_listings_public_browse_idx', ['ask_price_minor', 'id']);
    expect(pricePlan.planJson).not.toContain('date_trunc');

    const priceCurrencyPlan = await explainPlan({ sort: 'price_asc', currency: 'JPY', cursor: priceCursor, limit: 20 });
    expectIndexScan(priceCurrencyPlan, 'resale_listings_public_browse_idx', ['ask_price_minor', 'id']);
    expect(priceCurrencyPlan.planJson).not.toContain('date_trunc');

    const recentCursor = encodeResaleCursor({ sort: 'recent', listedAt: meta.midListedAt, id: meta.midRecentId });
    const recentPlan = await explainPlan({ sort: 'recent', cursor: recentCursor, limit: 20 });
    expectIndexScan(recentPlan, 'resale_listings_public_recent_idx', ['listed_at', 'id']);
    expect(recentPlan.planJson).not.toContain('date_trunc');

    const recentCurrencyPlan = await explainPlan({ sort: 'recent', currency: 'USD', cursor: recentCursor, limit: 20 });
    expectIndexScan(recentCurrencyPlan, 'resale_listings_public_recent_currency_idx', ['listed_at', 'id']);
    expect(recentCurrencyPlan.planJson).not.toContain('date_trunc');
  });
});
