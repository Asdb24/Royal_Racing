import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from '../src/db/schema';
import type { Db } from '../src/db/client';
import { holdSeats } from '../src/modules/booking';

export const RR_PAY_URL = 'postgres://royal:royal@127.0.0.1:5434/rr_pay';
export const BASE_URL = 'http://127.0.0.1:3150';
export const REPORTS_DIR = path.resolve(process.cwd(), '..', 'reports', 'p4-checkout-pages');

export function ensureReportsDir(): void {
  fs.mkdirSync(REPORTS_DIR, { recursive: true });
}

export function loadEnvValue(name: string): string {
  const fromProc = process.env[name];
  if (fromProc && fromProc.length > 0) return fromProc;
  const content = fs.readFileSync(path.resolve(process.cwd(), '.env'), 'utf8');
  const match = content.match(new RegExp(`^${name}=([^\\r\\n]*)`, 'm'));
  if (!match) throw new Error(`Missing ${name} in .env`);
  return match[1]!.trim();
}

export async function openPayDb(): Promise<{ pool: pg.Pool; db: Db }> {
  const pool = new pg.Pool({ connectionString: RR_PAY_URL });
  const db = drizzle(pool, { schema, casing: 'snake_case' }) as unknown as Db;
  return { pool, db };
}

export interface TestUser {
  id: string;
  email: string;
  password: string;
  name: string;
}

export function randomEmail(prefix = 'p4'): string {
  return `${prefix}-${crypto.randomBytes(6).toString('hex')}@royal-test.example`;
}

export function randomPassword(): string {
  return `Pw-${crypto.randomBytes(8).toString('hex')}!`;
}

export async function createVerifiedUserViaAuth(
  page: Page,
  pool: pg.Pool,
  opts?: { name?: string; locale?: 'en' | 'ja' | 'vi'; prefix?: string },
): Promise<TestUser> {
  const email = randomEmail(opts?.prefix ?? 'buyer');
  const password = randomPassword();
  const name = opts?.name ?? 'Kenji Tester';
  const locale = opts?.locale ?? 'en';

  const res = await page.request.post(`${BASE_URL}/api/auth/sign-up/email`, {
    data: { name, email, password, locale },
    headers: { Origin: BASE_URL },
  });
  if (!res.ok()) {
    throw new Error(`sign-up failed: ${res.status()} ${await res.text()}`);
  }
  const userRow = await pool.query<{ id: string }>(
    'SELECT id FROM users WHERE email = $1',
    [email],
  );
  const id = userRow.rows[0]?.id;
  if (!id) throw new Error('User row missing after sign-up');
  await pool.query('UPDATE users SET email_verified = true WHERE id = $1', [id]);

  const signInRes = await page.request.post(`${BASE_URL}/api/auth/sign-in/email`, {
    data: { email, password },
    headers: { Origin: BASE_URL },
  });
  if (!signInRes.ok()) {
    throw new Error(`sign-in failed: ${signInRes.status()} ${await signInRes.text()}`);
  }
  return { id, email, password, name };
}

export async function findOpenRaceDay(
  pool: pg.Pool,
  currency: 'USD' | 'JPY',
  minDaysAhead = 14,
): Promise<{ raceDayId: number; slug: string; venueId: number; standId: number; seatIds: number[] }> {
  const dayRes = await pool.query<{
    id: number;
    slug: string;
    venue_id: number;
    stand_id: number;
  }>(
    `
    SELECT rd.id, rd.slug, rd.venue_id, rds.stand_id
    FROM race_days rd
    JOIN venues v ON v.id = rd.venue_id
    JOIN race_day_stands rds ON rds.race_day_id = rd.id
    JOIN stands st ON st.id = rds.stand_id
    WHERE rd.status = 'on_sale'
      AND v.currency = $1
      AND st.kind = 'reserved'
      AND rd.first_race_at > now() + ($2 || ' days')::interval
    ORDER BY rd.first_race_at ASC, rds.price_minor DESC
    LIMIT 1
    `,
    [currency, minDaysAhead],
  );
  const row = dayRes.rows[0];
  if (!row) throw new Error(`No on_sale ${currency} race day found`);

  const seatRes = await pool.query<{ id: number }>(
    `
    SELECT s.id
    FROM seats s
    WHERE s.stand_id = $1
      AND s.type = 'standard'
      AND NOT EXISTS (
        SELECT 1 FROM seat_claims sc
        WHERE sc.race_day_id = $2
          AND sc.seat_id = s.id
          AND (sc.state = 'sold' OR sc.expires_at > now())
      )
    ORDER BY s.id ASC
    LIMIT 6
    `,
    [row.stand_id, row.id],
  );
  if (seatRes.rows.length < 2) throw new Error('Not enough free seats');
  return {
    raceDayId: Number(row.id),
    slug: row.slug,
    venueId: Number(row.venue_id),
    standId: Number(row.stand_id),
    seatIds: seatRes.rows.map((r) => Number(r.id)),
  };
}

export async function ensureRaceDayAddOn(
  pool: pg.Pool,
  raceDayId: number,
  currency: 'USD' | 'JPY',
  capacity = 10,
): Promise<{ raceDayAddOnId: number; priceMinor: number }> {
  const existing = await pool.query<{ id: number; price_minor: number }>(
    `SELECT id, price_minor FROM race_day_add_ons WHERE race_day_id = $1 ORDER BY id ASC LIMIT 1`,
    [raceDayId],
  );
  if (existing.rows[0]) {
    await pool.query(
      'UPDATE race_day_add_ons SET capacity = GREATEST(capacity, $2) WHERE id = $1',
      [existing.rows[0].id, capacity],
    );
    return {
      raceDayAddOnId: Number(existing.rows[0].id),
      priceMinor: Number(existing.rows[0].price_minor),
    };
  }
  const addOnRes = await pool.query<{ id: number }>(
    `
    INSERT INTO add_ons (kind, name_en, name_ja, name_vi)
    VALUES ('parking', 'Paddock Parking Pass', 'パドック駐車券', 'Vé đỗ xe khu Paddock')
    RETURNING id
    `,
  );
  const priceMinor = currency === 'JPY' ? 2000 : 2500;
  const rdaoRes = await pool.query<{ id: number }>(
    `
    INSERT INTO race_day_add_ons (race_day_id, add_on_id, price_minor, currency, capacity)
    VALUES ($1, $2, $3, $4, $5)
    RETURNING id
    `,
    [raceDayId, addOnRes.rows[0]!.id, priceMinor, currency, capacity],
  );
  return { raceDayAddOnId: Number(rdaoRes.rows[0]!.id), priceMinor };
}

export async function holdSeatsForUser(
  db: Db,
  userId: string,
  raceDayId: number,
  seatIds: number[],
  locale: 'en' | 'ja' | 'vi' = 'en',
): Promise<{ orderCode: string; orderId: number }> {
  const result = await holdSeats(db, { userId, raceDayId, seatIds, locale });
  if (!result.ok) {
    throw new Error(`holdSeats failed: ${JSON.stringify(result.error)}`);
  }
  const rows = await db
    .select({ id: schema.orders.id, code: schema.orders.code })
    .from(schema.orders)
    .where(eq(schema.orders.code, result.value.code));
  return { orderCode: result.value.code, orderId: rows[0]!.id };
}

export const AXE_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag2aaa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
  'best-practice',
] as const;
