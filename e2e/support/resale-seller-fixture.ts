import type { Db } from '../../src/db/client';
import { createVerifiedUserViaAuth, openPayDb } from '../checkout-support';
import type { Page } from '@playwright/test';
import { createTransfer } from '../../src/modules/tickets';
import { clearResaleDays } from './resale-day-reset';
import type { DayInfo } from './resale-orders';

export { buyPaidOrder, seedHeldListing, seedSellerListing, seedSoldListing } from './resale-orders';

type PayDb = Awaited<ReturnType<typeof openPayDb>>;

export const SELLER_DAYS = {
  flow: 'tokyo-2027-10-02',
  states: 'tokyo-2027-10-03',
  admin: 'tokyo-2027-10-09',
  noJs: 'tokyo-2027-10-10',
  a11y: 'tokyo-2027-10-11',
} as const;

export async function resetSellerDay(pool: PayDb['pool'], slug: string): Promise<DayInfo> {
  const dayRes = await pool.query<{ id: number; venue_id: number }>(
    'SELECT id, venue_id FROM race_days WHERE slug = $1',
    [slug],
  );
  const row = dayRes.rows[0];
  if (!row) throw new Error(`Missing race day ${slug}`);
  const raceDayId = Number(row.id);
  const venueId = Number(row.venue_id);

  await clearResaleDays(pool, [raceDayId]);

  const standRes = await pool.query<{ stand_id: number; price_minor: number; currency: 'USD' | 'JPY' }>(
    `SELECT rds.stand_id, rds.price_minor, rds.currency
     FROM race_day_stands rds JOIN stands st ON st.id = rds.stand_id
     WHERE rds.race_day_id = $1 AND st.kind = 'reserved'
     ORDER BY st.id ASC LIMIT 1`,
    [raceDayId],
  );
  const stand = standRes.rows[0];
  if (!stand) throw new Error(`Missing reserved stand on ${slug}`);
  const seatsRes = await pool.query<{ id: number }>(
    'SELECT id FROM seats WHERE stand_id = $1 ORDER BY id ASC LIMIT 12',
    [stand.stand_id],
  );
  return {
    raceDayId,
    venueId,
    standId: Number(stand.stand_id),
    seatIds: seatsRes.rows.map((s) => Number(s.id)),
    currency: stand.currency,
    priceMinor: Number(stand.price_minor),
  };
}

export async function seedPendingTransfer(
  db: Db,
  sellerId: string,
  ticketCode: string,
  recipientEmail: string,
): Promise<void> {
  const res = await createTransfer(db, {
    actorId: sellerId,
    ticketCode,
    toEmail: recipientEmail,
    ticketSecret: 'e2e-transfer-secret-0123456789abcdef',
  });
  if (!res.ok) throw new Error(`createTransfer failed: ${res.error}`);
}

export async function seedAdminSession(page: Page, pool: PayDb['pool'], prefix: string) {
  const user = await createVerifiedUserViaAuth(page, pool, { prefix });
  await pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [user.id]);
  return user;
}

export async function seedDemoAdminSession(page: Page, pool: PayDb['pool'], prefix: string) {
  const user = await createVerifiedUserViaAuth(page, pool, { prefix });
  await pool.query("UPDATE users SET role = 'admin', is_demo = true, demo_kind = 'admin', demo_expires_at = now() + interval '1 day' WHERE id = $1", [user.id]);
  return user;
}

export { openPayDb };
