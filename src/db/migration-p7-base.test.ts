import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, describe, expect, it } from 'vitest';
import type { Db } from './client';
import { orderItems, orders, outbox, payments, seatClaims, tickets, users } from './schema';
import * as schema from './schema';

const FULL_MIGRATIONS = path.resolve(import.meta.dirname, '../../drizzle');
const tempDirs: string[] = [];

function buildMigrationsUpTo(maxIdx: number): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `rr-pglite-p7-${maxIdx}-`));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(
    fs.readFileSync(path.join(FULL_MIGRATIONS, 'meta/_journal.json'), 'utf8'),
  ) as { version: string; dialect: string; entries: Array<{ idx: number; tag: string }> };
  const kept = journal.entries.filter((e) => e.idx <= maxIdx);
  fs.writeFileSync(
    path.join(dir, 'meta/_journal.json'),
    JSON.stringify({ ...journal, entries: kept }, null, 2),
  );
  for (const entry of kept) {
    fs.copyFileSync(
      path.join(FULL_MIGRATIONS, `${entry.tag}.sql`),
      path.join(dir, `${entry.tag}.sql`),
    );
    fs.copyFileSync(
      path.join(FULL_MIGRATIONS, `meta/${String(entry.idx).padStart(4, '0')}_snapshot.json`),
      path.join(dir, `meta/${String(entry.idx).padStart(4, '0')}_snapshot.json`),
    );
  }
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

async function seed0014BaseVenuesAndUsers(db: Db) {
  await db.execute(sql`
    INSERT INTO venues (slug, name_en, country, region, timezone, lat, lng, surface, direction, disciplines, organiser, status, source_url)
    VALUES
      ('tokyo-p7', 'Tokyo', 'JP', 'Tokyo', 'Asia/Tokyo', 35.66, 139.48, ARRAY['turf']::venue_surface[], 'left', ARRAY['gallop']::discipline[], 'JRA', 'active', 'https://example.com/jp'),
      ('kyoto-p7', 'Kyoto', 'JP', 'Kyoto', 'Asia/Tokyo', 34.90, 135.72, ARRAY['turf']::venue_surface[], 'right', ARRAY['gallop']::discipline[], 'JRA', 'active', 'https://example.com/kyoto')
  `);
  await db.execute(sql`INSERT INTO stands (venue_id, code, kind, capacity, covered, track_view) SELECT id, 'finish', 'reserved', 10, true, 'finish' FROM venues ORDER BY id`);
  await db.execute(sql`INSERT INTO seats (stand_id, block, row, number, type) SELECT id, 1, 'A', 1, 'standard' FROM stands ORDER BY id`);
  await db.execute(sql`INSERT INTO seats (stand_id, block, row, number, type) SELECT id, 1, 'A', 2, 'standard' FROM stands ORDER BY id`);
  await db.execute(sql`INSERT INTO race_days (slug, venue_id, on_date, first_race_at, status, date_status) SELECT slug || '-2027-05-01', id, '2027-05-01', '2027-05-01T10:00:00Z', 'on_sale', 'confirmed' FROM venues ORDER BY id`);
  await db.execute(sql`
    INSERT INTO users (id, name, email, email_verified, role, locale, is_demo, demo_kind, demo_expires_at)
    VALUES
      ('u-paid-only', 'Paid Buyer', 'paid@example.com', true, 'customer', 'en', false, NULL, NULL),
      ('u-pending', 'Pending Buyer', 'pending@example.com', true, 'customer', 'en', false, NULL, NULL),
      ('u-empty', 'Empty Buyer', 'empty@example.com', true, 'customer', 'en', false, NULL, NULL),
      ('u-demo', 'Demo Buyer', 'demo@demo.invalid', true, 'customer', 'en', true, 'customer', now() + interval '1 day')
  `);
}

async function seed0014World(db: Db) {
  await seed0014BaseVenuesAndUsers(db);
  const days = ((await db.execute(sql`SELECT id FROM race_days ORDER BY id`)) as { rows: Array<{ id: number }> }).rows;
  const seatRows = ((await db.execute(sql`SELECT id, stand_id FROM seats ORDER BY id`)) as { rows: Array<{ id: number; stand_id: number }> }).rows;
  await db.execute(sql`
    INSERT INTO orders (code, user_id, race_day_id, status, currency, total_minor, locale, expires_at, is_demo)
    VALUES
      ('RR23456789', 'u-paid-only', ${days[0]!.id}, 'paid', 'JPY', 3000, 'ja', '2027-06-01T00:00:00Z', false),
      ('RRABCDEFGH', 'u-pending', ${days[1]!.id}, 'pending', 'JPY', 3000, 'en', now() + interval '10 minutes', false),
      ('RRDEM2DEM2', 'u-demo', ${days[0]!.id}, 'pending', 'JPY', 3000, 'en', now() + interval '10 minutes', true)
  `);
  const ordRows = ((await db.execute(sql`SELECT id FROM orders ORDER BY id`)) as { rows: Array<{ id: number }> }).rows;
  await db.execute(sql`
    INSERT INTO order_items (order_id, seat_id, stand_id, price_minor, currency)
    VALUES
      (${ordRows[0]!.id}, ${seatRows[0]!.id}, ${seatRows[0]!.stand_id}, 3000, 'JPY'),
      (${ordRows[1]!.id}, ${seatRows[2]!.id}, ${seatRows[2]!.stand_id}, 3000, 'JPY'),
      (${ordRows[2]!.id}, ${seatRows[1]!.id}, ${seatRows[1]!.stand_id}, 3000, 'JPY')
  `);
  const paidItem = ((await db.execute(sql`SELECT id FROM order_items WHERE order_id = ${ordRows[0]!.id}`)) as { rows: Array<{ id: number }> }).rows[0]!;
  await db.execute(sql`
    INSERT INTO seat_claims (race_day_id, seat_id, user_id, order_id, state, expires_at)
    VALUES
      (${days[0]!.id}, ${seatRows[0]!.id}, 'u-paid-only', ${ordRows[0]!.id}, 'sold', NULL),
      (${days[1]!.id}, ${seatRows[2]!.id}, 'u-pending', ${ordRows[1]!.id}, 'held', now() + interval '10 minutes'),
      (${days[0]!.id}, ${seatRows[1]!.id}, 'u-demo', ${ordRows[2]!.id}, 'held', now() + interval '10 minutes')
  `);
  await db.execute(sql`
    INSERT INTO payments (order_id, gateway, gateway_ref, amount_minor, currency, status)
    VALUES
      (${ordRows[1]!.id}, 'simulator', 'sim_pend_1', 3000, 'JPY', 'open'),
      (${ordRows[2]!.id}, 'simulator', 'sim_demo_1', 3000, 'JPY', 'open')
  `);
  await db.execute(sql`
    INSERT INTO tickets (code, order_id, order_item_id, race_day_id, seat_id, holder_id, status)
    VALUES ('T23456789ABC', ${ordRows[0]!.id}, ${paidItem.id}, ${days[0]!.id}, ${seatRows[0]!.id}, 'u-paid-only', 'valid')
  `);
  return {
    day0: Number(days[0]!.id),
    day1: Number(days[1]!.id),
    seat0: Number(seatRows[0]!.id),
    stand0: Number(seatRows[0]!.stand_id),
    paidOrderId: Number(ordRows[0]!.id),
    pendingOrderId: Number(ordRows[1]!.id),
    demoOrderId: Number(ordRows[2]!.id),
  };
}

async function createUpgraded0016Db() {
  const client = new PGlite();
  const pgliteDb = drizzle(client, { schema, casing: 'snake_case' });
  const db = pgliteDb as unknown as Db;
  await migrate(pgliteDb, { migrationsFolder: buildMigrationsUpTo(14) });
  const fx = await seed0014World(db);
  await migrate(pgliteDb, { migrationsFolder: FULL_MIGRATIONS });
  return { db, fx };
}

describe('Phase 7.0 upgrade from populated 0014 to 0016', () => {
  it('backfills order_items.race_day_id, adds unique constraint, and seeds settings', async () => {
    const { db, fx } = await createUpgraded0016Db();
    const items = await db.select().from(orderItems).orderBy(orderItems.orderId);
    expect(items.map((i) => ({ orderId: i.orderId, raceDayId: i.raceDayId }))).toEqual([
      { orderId: fx.paidOrderId, raceDayId: fx.day0 },
      { orderId: fx.pendingOrderId, raceDayId: fx.day1 },
      { orderId: fx.demoOrderId, raceDayId: fx.day0 },
    ]);
    await db.insert(orderItems).values({
      orderId: fx.paidOrderId, raceDayId: fx.day1, seatId: fx.seat0, standId: fx.stand0, priceMinor: 3000, currency: 'JPY',
    });
    await expect(
      db.insert(orderItems).values({
        orderId: fx.paidOrderId, raceDayId: fx.day0, seatId: fx.seat0, standId: fx.stand0, priceMinor: 3000, currency: 'JPY',
      }),
    ).rejects.toThrow();
    const uniqueConstraint = (await db.execute(sql`
      SELECT contype FROM pg_constraint WHERE conname = 'order_items_id_day_seat_unique'
    `)) as { rows: Array<{ contype: string }> };
    expect(uniqueConstraint.rows).toEqual([{ contype: 'u' }]);
    const settingsRows = (await db.execute(sql`
      SELECT key, value FROM settings
      WHERE key IN ('transfer_expiry_hours', 'waitlist_offer_minutes', 'ballot_claim_hours')
      ORDER BY key
    `)) as { rows: Array<{ key: string; value: number }> };
    expect(settingsRows.rows).toEqual([
      { key: 'ballot_claim_hours', value: 48 },
      { key: 'transfer_expiry_hours', value: 48 },
      { key: 'waitlist_offer_minutes', value: 30 },
    ]);
  });

  it('exposes all Phase 7 enum values after 0015', async () => {
    const { db } = await createUpgraded0016Db();
    const outboxVals = (await db.execute(sql`SELECT unnest(enum_range(NULL::outbox_kind))::text AS v`)) as { rows: Array<{ v: string }> };
    expect(outboxVals.rows).toHaveLength(20);
    const claimVals = (await db.execute(sql`SELECT unnest(enum_range(NULL::seat_claim_state))::text AS v`)) as { rows: Array<{ v: string }> };
    expect(claimVals.rows.map((r) => r.v)).toEqual(['held', 'sold', 'waitlist_held']);
    const refundVals = (await db.execute(sql`SELECT unnest(enum_range(NULL::refund_reason))::text AS v`)) as { rows: Array<{ v: string }> };
    expect(refundVals.rows.map((r) => r.v)).toContain('resale');
  });
});

describe('Phase 7.0 delete-user trigger behavior', () => {
  it('delete-user trigger handles pending, paid-only, demo, and empty users without advance_waitlist', async () => {
    const { db, fx } = await createUpgraded0016Db();

    // Pending real user: releases held claim, expires payment, enqueues expire_payment.
    await db.delete(users).where(eq(users.id, 'u-pending'));
    expect((await db.select().from(orders).where(eq(orders.id, fx.pendingOrderId)))[0]?.status).toBe('cancelled');
    expect((await db.select().from(seatClaims).where(eq(seatClaims.orderId, fx.pendingOrderId)))).toHaveLength(0);
    expect((await db.select().from(payments).where(eq(payments.orderId, fx.pendingOrderId)))[0]?.status).toBe('expired');

    // Demo user with pending order + open payment: same clean release.
    await db.delete(users).where(eq(users.id, 'u-demo'));
    expect((await db.select().from(orders).where(eq(orders.id, fx.demoOrderId)))[0]?.status).toBe('cancelled');
    expect((await db.select().from(seatClaims).where(eq(seatClaims.orderId, fx.demoOrderId)))).toHaveLength(0);
    expect((await db.select().from(payments).where(eq(payments.orderId, fx.demoOrderId)))[0]?.status).toBe('expired');

    // Paid-only user: no early-exit bug, nulls out user_id/holder_id while preserving sold claim and ticket.
    await db.delete(users).where(eq(users.id, 'u-paid-only'));
    const [paidOrder] = await db.select().from(orders).where(eq(orders.id, fx.paidOrderId));
    expect(paidOrder?.status).toBe('paid');
    expect(paidOrder?.userId).toBeNull();
    const [soldClaim] = await db.select().from(seatClaims).where(eq(seatClaims.orderId, fx.paidOrderId));
    expect(soldClaim?.state).toBe('sold');
    expect(soldClaim?.userId).toBeNull();
    const [ticket] = await db.select().from(tickets).where(eq(tickets.orderId, fx.paidOrderId));
    expect(ticket?.holderId).toBeNull();

    // Empty user: clean early exit.
    await db.delete(users).where(eq(users.id, 'u-empty'));
    expect(await db.select().from(users)).toHaveLength(0);

    const outboxRows = await db.select().from(outbox);
    expect(outboxRows.map((r) => r.kind)).toEqual(['expire_payment', 'expire_payment']);
  });
});
