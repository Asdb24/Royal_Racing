import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { createTestDb } from '@/db/testing';
import { createResaleListing, listPublicResaleListings } from './index';
import { buyReservedTicket, seedResaleWorld } from './resale-test-fixtures';
import type { ResaleSort } from './types';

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
  });

  it('skips nothing when several tickets were listed within one millisecond', async () => {
    for (const [index, id] of ids.entries()) {
      const listedAt = `2026-10-01T00:00:00.1234${9 - index}Z`;
      await db.execute(sql`UPDATE resale_listings SET listed_at = ${listedAt}::timestamptz WHERE id = ${id}`);
    }
    expect((await readAllPages('recent')).sort((x, y) => x - y)).toEqual(ids);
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
