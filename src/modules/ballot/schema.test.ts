import { eq, sql } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, stands, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';

const VALID_HEX = 'a'.repeat(64);
const VALID_HEX_2 = 'b'.repeat(64);
const VALID_CT = `v2:abcd1234:${'1'.repeat(24)}:${'2'.repeat(32)}:${'3'.repeat(128)}`;

let db: Db;

async function seedBaseWorld() {
  const [v1] = await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [v2] = await db.insert(venues).values({
    slug: 'kyoto', nameEn: 'Kyoto', country: 'JP', region: 'Kyoto', timezone: 'Asia/Tokyo',
    lat: 34.9, lng: 135.72, surface: ['turf'], direction: 'right', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/kyoto',
  }).returning();
  const [s1] = await db.insert(stands).values({ venueId: v1!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish' }).returning();
  const [s2] = await db.insert(stands).values({ venueId: v2!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish' }).returning();
  const [d1] = await db.insert(raceDays).values({ slug: 'tokyo-2027-05-30', venueId: v1!.id, onDate: '2027-05-30', firstRaceAt: new Date('2027-05-30T06:00:00Z'), status: 'on_sale', dateStatus: 'confirmed' }).returning();
  const [d2] = await db.insert(raceDays).values({ slug: 'kyoto-2027-05-30', venueId: v2!.id, onDate: '2027-05-30', firstRaceAt: new Date('2027-05-30T06:00:00Z'), status: 'on_sale', dateStatus: 'confirmed' }).returning();
  await db.insert(raceDayStands).values({ raceDayId: d1!.id, standId: s1!.id, venueId: v1!.id, priceMinor: 5000, currency: 'JPY' });
  await db.insert(users).values([
    { id: 'u1', name: 'One', email: 'u1@example.com', emailVerified: true },
    { id: 'u2', name: 'Two', email: 'u2@example.com', emailVerified: true },
  ]);
  return { v1: v1!, v2: v2!, s1: s1!, s2: s2!, d1: d1!, d2: d2! };
}

function lotteryInsertSql(raceDayId: number, overrides: Record<string, string>) {
  const c = {
    status: `'scheduled'`, opens: `'2027-05-01T00:00:00Z'`, closes: `'2027-05-05T00:00:00Z'`,
    claim_hours: '48', claim_ends: 'NULL', commitment: `'${VALID_HEX}'`, ct: `'${VALID_CT}'`,
    revealed: 'NULL', digest: 'NULL', caps: 'NULL', drawn_at: 'NULL', ...overrides,
  };
  return sql.raw(`
    INSERT INTO lotteries (race_day_id, status, registration_opens_at, registration_closes_at, claim_window_hours, claim_ends_at, seed_commitment, seed_secret_ciphertext, seed_revealed, entries_digest, stand_capacities, drawn_at)
    VALUES (${raceDayId}, ${c.status}::lottery_status, ${c.opens}::timestamptz, ${c.closes}::timestamptz, ${c.claim_hours}, ${c.claim_ends}::timestamptz, ${c.commitment}, ${c.ct}, ${c.revealed}, ${c.digest}, ${c.caps}::jsonb, ${c.drawn_at}::timestamptz)
  `);
}

beforeEach(async () => { db = await createTestDb(); });

it('creates lotteries, lottery_entries, orders.lottery_entry_id, and seeds ballot_claim_hours', async () => {
  const tables = (await db.execute(sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('lotteries', 'lottery_entries') ORDER BY table_name`)) as { rows: Array<{ table_name: string }> };
  expect(tables.rows.map((r) => r.table_name)).toEqual(['lotteries', 'lottery_entries']);
  const col = (await db.execute(sql`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'lottery_entry_id'`)) as { rows: Array<{ column_name: string }> };
  expect(col.rows).toHaveLength(1);
  const setting = (await db.execute(sql`SELECT value FROM settings WHERE key = 'ballot_claim_hours'`)) as { rows: Array<{ value: number }> };
  expect(setting.rows[0]?.value).toBe(48);
});

it('enforces CHECK constraints on lotteries', async () => {
  const fx = await seedBaseWorld();
  const ins = (o: Record<string, string>) => lotteryInsertSql(fx.d1.id, o);
  await expect(db.execute(ins({ commitment: `'not-hex'` }))).rejects.toThrow();
  await expect(db.execute(ins({ ct: `'plain-secret'` }))).rejects.toThrow();
  await expect(db.execute(ins({ claim_hours: '0' }))).rejects.toThrow();
  await expect(db.execute(ins({ claim_hours: '169' }))).rejects.toThrow();
  await expect(db.execute(ins({ closes: `'2027-05-01T00:00:00Z'` }))).rejects.toThrow();
  await expect(db.execute(ins({ status: `'open'`, revealed: `'${VALID_HEX_2}'` }))).rejects.toThrow();
  await expect(db.execute(ins({ status: `'claim_window'`, claim_ends: `'2027-05-07T00:00:00Z'` }))).rejects.toThrow();
  await expect(db.execute(ins({ status: `'completed'`, revealed: `'${VALID_HEX_2}'`, digest: `'${VALID_HEX}'`, caps: `'{"1": -5}'`, drawn_at: `'2027-05-05T01:00:00Z'` }))).rejects.toThrow();
  await expect(db.execute(ins({ status: `'completed'`, revealed: `'${VALID_HEX_2}'`, digest: `'${VALID_HEX}'`, caps: `'{"1": 2.5}'`, drawn_at: `'2027-05-05T01:00:00Z'` }))).rejects.toThrow();
  await expect(db.execute(ins({ status: `'completed'`, revealed: `'${VALID_HEX_2}'`, digest: `'${VALID_HEX}'`, caps: `'[1,2]'`, drawn_at: `'2027-05-05T01:00:00Z'` }))).rejects.toThrow();
  await db.execute(ins({ status: `'cancelled'` }));
  await db.execute(lotteryInsertSql(fx.d2.id, { status: `'cancelled'`, revealed: `'${VALID_HEX_2}'`, digest: `'${VALID_HEX}'`, caps: `'{"${fx.s2.id}": 10}'`, drawn_at: `'2027-05-05T01:00:00Z'` }));
});

it('enforces partial unique indexes and composite FKs on lottery_entries and orders', async () => {
  const fx = await seedBaseWorld();
  const lRows = (await db.execute(sql`INSERT INTO lotteries (race_day_id, status, registration_opens_at, registration_closes_at, claim_window_hours, seed_commitment, seed_secret_ciphertext) VALUES (${fx.d1.id}, 'open', '2027-05-01T00:00:00Z', '2027-05-05T00:00:00Z', 48, ${VALID_HEX}, ${VALID_CT}) RETURNING id`)) as { rows: Array<{ id: number }> };
  const lotteryId = Number(lRows.rows[0]!.id);
  await expect(db.execute(sql`INSERT INTO lottery_entries (lottery_id, race_day_id, stand_id, venue_id, user_id, quantity) VALUES (${lotteryId}, ${fx.d1.id}, ${fx.s2.id}, ${fx.v1.id}, 'u1', 2)`)).rejects.toThrow();
  await expect(db.execute(sql`INSERT INTO lottery_entries (lottery_id, race_day_id, stand_id, venue_id, user_id, quantity) VALUES (${lotteryId}, ${fx.d2.id}, ${fx.s2.id}, ${fx.v2.id}, 'u1', 2)`)).rejects.toThrow();
  const e1 = Number(((await db.execute(sql`INSERT INTO lottery_entries (lottery_id, race_day_id, stand_id, venue_id, user_id, quantity) VALUES (${lotteryId}, ${fx.d1.id}, ${fx.s1.id}, ${fx.v1.id}, 'u1', 2) RETURNING id`)) as { rows: Array<{ id: number }> }).rows[0]!.id);
  await expect(db.execute(sql`INSERT INTO lottery_entries (lottery_id, race_day_id, stand_id, venue_id, user_id, quantity) VALUES (${lotteryId}, ${fx.d1.id}, ${fx.s1.id}, ${fx.v1.id}, 'u1', 1)`)).rejects.toThrow();
  await db.execute(sql`UPDATE lottery_entries SET status = 'withdrawn', resolved_at = now() WHERE id = ${e1}`);
  const e2 = Number(((await db.execute(sql`INSERT INTO lottery_entries (lottery_id, race_day_id, stand_id, venue_id, user_id, quantity) VALUES (${lotteryId}, ${fx.d1.id}, ${fx.s1.id}, ${fx.v1.id}, 'u1', 3) RETURNING id`)) as { rows: Array<{ id: number }> }).rows[0]!.id);
  await db.execute(sql`INSERT INTO orders (code, user_id, race_day_id, status, currency, total_minor, locale, expires_at, lottery_entry_id) VALUES ('RR23456789', 'u1', ${fx.d1.id}, 'expired', 'JPY', 5000, 'en', now(), ${e2}), ('RRABCDEFGH', 'u1', ${fx.d1.id}, 'cancelled', 'JPY', 5000, 'en', now(), ${e2}), ('RRJKLMNPQR', 'u1', ${fx.d1.id}, 'paid', 'JPY', 5000, 'en', now(), ${e2})`);
  await expect(db.execute(sql`INSERT INTO orders (code, user_id, race_day_id, status, currency, total_minor, locale, expires_at, lottery_entry_id) VALUES ('RRSTUVWXYZ', 'u1', ${fx.d1.id}, 'refunded', 'JPY', 5000, 'en', now(), ${e2})`)).rejects.toThrow();
});

it('delete-user trigger cancels submitted and preserves draw_rank on won entries', async () => {
  const fx = await seedBaseWorld();
  const lotteryId = Number(((await db.execute(sql`INSERT INTO lotteries (race_day_id, status, registration_opens_at, registration_closes_at, claim_window_hours, seed_commitment, seed_secret_ciphertext) VALUES (${fx.d1.id}, 'open', '2027-05-01T00:00:00Z', '2027-05-05T00:00:00Z', 48, ${VALID_HEX}, ${VALID_CT}) RETURNING id`)) as { rows: Array<{ id: number }> }).rows[0]!.id);
  const eSub = Number(((await db.execute(sql`INSERT INTO lottery_entries (lottery_id, race_day_id, stand_id, venue_id, user_id, quantity) VALUES (${lotteryId}, ${fx.d1.id}, ${fx.s1.id}, ${fx.v1.id}, 'u1', 2) RETURNING id`)) as { rows: Array<{ id: number }> }).rows[0]!.id);
  const eWon = Number(((await db.execute(sql`INSERT INTO lottery_entries (lottery_id, race_day_id, stand_id, venue_id, user_id, quantity, status, draw_rank, claim_expires_at) VALUES (${lotteryId}, ${fx.d1.id}, ${fx.s1.id}, ${fx.v1.id}, 'u2', 1, 'won', ${VALID_HEX_2}, '2027-05-07T00:00:00Z') RETURNING id`)) as { rows: Array<{ id: number }> }).rows[0]!.id);
  await db.delete(users).where(eq(users.id, 'u1'));
  await db.delete(users).where(eq(users.id, 'u2'));
  const afterU1 = ((await db.execute(sql`SELECT status, user_id, draw_rank FROM lottery_entries WHERE id = ${eSub}`)) as { rows: Array<{ status: string; user_id: string | null; draw_rank: string | null }> }).rows[0];
  expect(afterU1).toEqual({ status: 'cancelled', user_id: null, draw_rank: null });
  const afterU2 = ((await db.execute(sql`SELECT status, user_id, draw_rank, claim_expires_at FROM lottery_entries WHERE id = ${eWon}`)) as { rows: Array<{ status: string; user_id: string | null; draw_rank: string | null; claim_expires_at: string | null }> }).rows[0];
  expect(afterU2?.status).toBe('cancelled');
  expect(afterU2?.user_id).toBeNull();
  expect(afterU2?.draw_rank).toBe(VALID_HEX_2);
  expect(afterU2?.claim_expires_at).not.toBeNull();
});
