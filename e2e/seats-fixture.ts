import crypto from 'node:crypto';
import type { BrowserContext, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import pg from 'pg';
import { SITE_URL, disposableDatabaseUrl } from './support/environment';

export const AXE_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag2aaa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
  'best-practice',
] as const;

export async function withDb<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: disposableDatabaseUrl() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export async function resetDayOrders(slug: string): Promise<void> {
  await withDb(async (client) => {
    const res = await client.query<{ id: number }>('SELECT id FROM race_days WHERE slug = $1', [slug]);
    const dayId = res.rows[0]?.id;
    if (!dayId) return;
    await client.query(
      `UPDATE resale_listings
       SET status = 'withdrawn', held_by_order_id = NULL, hold_expires_at = NULL, resolved_at = clock_timestamp()
       WHERE race_day_id = $1 AND status IN ('listed', 'held')`,
      [dayId],
    );
    await client.query(
      `UPDATE ticket_transfers SET status = 'cancelled_by_system', resolved_at = clock_timestamp()
       WHERE status = 'pending' AND ticket_id IN (SELECT id FROM tickets WHERE race_day_id = $1)`,
      [dayId],
    );
    await client.query(
      `UPDATE tickets SET status = 'cancelled', cancelled_at = clock_timestamp()
       WHERE race_day_id = $1 AND status <> 'cancelled'`,
      [dayId],
    );
    await client.query('DELETE FROM seat_claims WHERE race_day_id = $1', [dayId]);
    await client.query(
      `UPDATE orders SET status = 'expired' WHERE race_day_id = $1 AND status = 'pending'`,
      [dayId],
    );
  });
}

export async function setOrderRemainingSeconds(code: string, seconds: number): Promise<void> {
  await withDb(async (client) => {
    const rows = await client.query<{ id: number }>('SELECT id FROM orders WHERE code = $1', [code]);
    const orderId = rows.rows[0]?.id;
    if (!orderId) throw new Error(`Order ${code} not found`);
    await client.query(
      `UPDATE orders SET expires_at = clock_timestamp() + ($1 || ' seconds')::interval WHERE id = $2`,
      [String(seconds), orderId],
    );
    await client.query(
      `UPDATE seat_claims SET expires_at = clock_timestamp() + ($1 || ' seconds')::interval WHERE order_id = $2 AND state = 'held'`,
      [String(seconds), orderId],
    );
  });
}

export async function getSeatIdsForStand(
  slug: string,
  standCode: string,
  labels: readonly string[],
): Promise<number[]> {
  return withDb(async (client) => {
    const res = await client.query<{ id: number; row: string; number: number }>(
      `
        SELECT s.id, s.row, s.number
        FROM race_days rd
        JOIN stands st ON st.venue_id = rd.venue_id AND st.code = $2::stand_code
        JOIN seats s ON s.stand_id = st.id
        WHERE rd.slug = $1
      `,
      [slug, standCode],
    );
    const byLabel = new Map(res.rows.map((r) => [`${r.row}${r.number}`, Number(r.id)]));
    return labels.map((lbl) => {
      const id = byLabel.get(lbl);
      if (!id) throw new Error(`Missing seat ${lbl} in ${slug}/${standCode}`);
      return id;
    });
  });
}

export async function getRaceDayId(slug: string): Promise<number> {
  return withDb(async (client) => {
    const res = await client.query<{ id: number }>('SELECT id FROM race_days WHERE slug = $1', [slug]);
    if (!res.rows[0]) throw new Error(`Missing race day ${slug}`);
    return Number(res.rows[0].id);
  });
}

export function randomCreds(prefix = 'seat') {
  const token = crypto.randomBytes(5).toString('hex');
  return {
    name: `Guest ${prefix} ${token}`,
    email: `${prefix}-${token}@royal-test.example`,
    password: `Pw-${crypto.randomBytes(8).toString('hex')}!`,
  };
}

export async function createVerifiedSession(
  context: BrowserContext,
  creds: { name: string; email: string; password: string },
  locale: 'en' | 'ja' | 'vi' = 'en',
): Promise<void> {
  const signUp = await context.request.post(`${SITE_URL}/api/auth/sign-up/email`, {
    headers: { Origin: SITE_URL },
    data: { name: creds.name, email: creds.email, password: creds.password, locale },
  });
  expect(signUp.status(), `signUp ${creds.email}`).toBe(200);
  await withDb(async (client) => {
    await client.query('UPDATE users SET email_verified = true WHERE lower(email) = lower($1)', [creds.email]);
  });
  const signIn = await context.request.post(`${SITE_URL}/api/auth/sign-in/email`, {
    headers: { Origin: SITE_URL },
    data: { email: creds.email, password: creds.password },
  });
  expect(signIn.status(), `signIn ${creds.email}`).toBe(200);
}

export async function waitHydrated(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const el = document.querySelector('#stands-heading');
    return el !== null && document.readyState === 'complete' && document.documentElement.dataset.motionReady === '1';
  });
}

export async function selectStand(page: Page, code: 'bend' | 'main' | 'finish' | 'standing'): Promise<void> {
  const radio = page.locator(`#stand-${code} input[type="radio"]`);
  await radio.check();
  await expect(page.locator(`#stand-${code}`)).toHaveAttribute('data-selected', 'true');
}

export async function selectSeatOnMap(page: Page, key: string): Promise<void> {
  const node = page.locator(`[data-seat-key="${key}"]`);
  await expect(node).toBeVisible();
  await node.click();
  await expect(node).toHaveAttribute('aria-pressed', 'true');
}

export async function clickHoldAndWaitBar(page: Page): Promise<string> {
  const holdBtn = page.locator('[data-testid="seat-summary-panel"] button', { hasText: /Hold seats|座席を確保する|Giữ ghế/ });
  await holdBtn.click();
  const bar = page.getByTestId('hold-bar');
  await expect(bar).toBeVisible({ timeout: 15_000 });
  const code = await bar.getAttribute('data-order-code');
  expect(code).toMatch(/^RR[A-Z0-9]{8}$/);
  return code!;
}
