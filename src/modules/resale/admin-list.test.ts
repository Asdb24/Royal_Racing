import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { createTestDb } from '@/db/testing';
import { enableDemoModeForTest } from '@/modules/demo/demo-test-fixtures';
import type { Viewer } from '@/modules/identity';

enableDemoModeForTest();
import { createResaleListing, getAdminResaleListing, listAdminResaleListings } from './index';
import { buyReservedTicket, seedResaleWorld, type ResaleTestWorld } from './resale-test-fixtures';

const ADMIN: Viewer = {
  id: 'list-admin', name: 'Admin', email: 'list-admin@example.com',
  emailVerified: true, role: 'admin', locale: 'en', isDemo: false,
};
const DEMO_ADMIN: Viewer = { ...ADMIN, id: 'list-demo-admin', email: 'list-admin@demo.invalid', isDemo: true };

let db: Db;
let fx: ResaleTestWorld;
let listingId: number;

/** Copies the one real listing as finished ones, each a minute older than the last. */
async function addOldListings(count: number): Promise<void> {
  await db.execute(sql`
    INSERT INTO resale_listings (
      ticket_id, seller_user_id, seller_order_id, race_day_id, stand_id, seat_id,
      original_price_minor, ask_price_minor, currency, status, is_demo, listed_at, resolved_at
    )
    SELECT ticket_id, seller_user_id, seller_order_id, race_day_id, stand_id, seat_id,
      original_price_minor, ask_price_minor, currency, 'withdrawn', is_demo,
      listed_at - make_interval(mins => n), listed_at
    FROM resale_listings, generate_series(1, ${count}) AS n
    WHERE id = ${listingId}
  `);
}

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedResaleWorld(db);
  await db.execute(sql`
    INSERT INTO users (id, name, email, email_verified, role, is_demo, demo_kind, demo_expires_at)
    VALUES (${ADMIN.id}, 'Admin', ${ADMIN.email}, true, 'admin', false, NULL, NULL),
      (${DEMO_ADMIN.id}, 'Admin', ${DEMO_ADMIN.email}, true, 'admin', true, 'admin', now() + interval '1 day')
  `);
  const bought = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
  const listed = await createResaleListing(db, { actorId: fx.seller, ticketCode: bought.ticketCodes[0]!, askPriceMinor: 8_000 });
  if (!listed.ok) throw new Error(listed.error);
  listingId = listed.value.id;
});

describe('listAdminResaleListings', () => {
  it('reaches every listing through its pages, newest first', async () => {
    await addOldListings(30);
    const first = await listAdminResaleListings(db, ADMIN);
    const second = await listAdminResaleListings(db, ADMIN, { page: 2 });
    const past = await listAdminResaleListings(db, ADMIN, { page: 99 });
    if (!first.ok || !second.ok || !past.ok) throw new Error('list refused');
    expect(first.value).toMatchObject({ total: 31, page: 1, pages: 2 });
    expect(first.value.items[0]!.id).toBe(listingId);
    expect(past.value.page).toBe(2);
    const ids = [...first.value.items, ...second.value.items].map((item) => item.id);
    expect(new Set(ids).size).toBe(31);
  });

  it('counts only the chosen status', async () => {
    await addOldListings(2);
    const listed = await listAdminResaleListings(db, ADMIN, { status: 'listed' });
    expect(listed.ok && listed.value).toMatchObject({ total: 1, pages: 1 });
  });

  it('hides a real seller from a demo admin and refuses everyone who is not staff', async () => {
    const one = await getAdminResaleListing(db, DEMO_ADMIN, listingId);
    if (!one.ok || !one.value) throw new Error('listing missing');
    expect(one.value.demoProtected).toBe(true);
    expect(one.value.sellerEmail).toBe('[redacted]');
    expect(await listAdminResaleListings(db, null)).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
    expect(await getAdminResaleListing(db, { ...ADMIN, id: fx.seller }, listingId)).toEqual({ ok: false, error: 'FORBIDDEN' });
  });
});
