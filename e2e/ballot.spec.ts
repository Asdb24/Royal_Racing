import crypto from 'node:crypto';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { grantAdminCli, randomAccount, signUpVerifyAndSignIn } from './admin-helpers';
import { clickHoldAndWaitBar, createVerifiedSession, randomCreds, selectSeatOnMap, waitHydrated, withDb } from './seats-fixture';

const DAY_SLUG = 'chukyo-2027-03-28';

async function resetBallotDay(slug: string): Promise<void> {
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
    await client.query(`UPDATE orders SET status = 'expired' WHERE race_day_id = $1 AND status = 'pending'`, [dayId]);
    const removableOrderFilter = `o.race_day_id = $1
      AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.order_id = o.id)
      AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id)
      AND NOT EXISTS (SELECT 1 FROM order_add_ons oa WHERE oa.order_id = o.id)
      AND NOT EXISTS (SELECT 1 FROM tickets t WHERE t.order_id = o.id)
      AND NOT EXISTS (SELECT 1 FROM refunds r WHERE r.order_id = o.id)`;
    await client.query(`DELETE FROM order_items WHERE order_id IN (SELECT o.id FROM orders o WHERE ${removableOrderFilter})`, [dayId]);
    await client.query(`DELETE FROM orders o WHERE ${removableOrderFilter}`, [dayId]);
    await client.query(
      `DELETE FROM lottery_entries le WHERE le.race_day_id = $1 AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.lottery_entry_id = le.id)`,
      [dayId],
    );
    await client.query(
      `DELETE FROM lotteries l WHERE l.race_day_id = $1 AND NOT EXISTS (SELECT 1 FROM lottery_entries le WHERE le.lottery_id = l.id)`,
      [dayId],
    );
    await client.query("UPDATE race_days SET status = 'on_sale' WHERE id = $1", [dayId]);
  });
}

async function createFreshBallotDay(templateSlug: string): Promise<{ dayId: number; daySlug: string }> {
  return withDb(async (client) => {
    await client.query('BEGIN');
    try {
      await client.query('SELECT pg_advisory_xact_lock(728191528)');
      const tpl = await client.query<{ id: number; venue_id: number; timezone: string }>(
        `SELECT rd.id, rd.venue_id, v.timezone
         FROM race_days rd JOIN venues v ON v.id = rd.venue_id
         WHERE rd.slug = $1`,
        [templateSlug],
      );
      const row = tpl.rows[0];
      if (!row) throw new Error(`Template race day not found: ${templateSlug}`);
      const nextDateRes = await client.query<{ on_date: string }>(
        `SELECT GREATEST(current_date + 300, COALESCE((SELECT MAX(on_date) + 1 FROM race_days WHERE venue_id = $1), current_date + 300))::text AS on_date`,
        [row.venue_id],
      );
      const onDate = nextDateRes.rows[0]!.on_date;
      const daySlug = `e2e-ballot-${crypto.randomBytes(4).toString('hex')}`;
      const ins = await client.query<{ id: number }>(
        `INSERT INTO race_days (slug, venue_id, on_date, first_race_at, status, date_status)
         VALUES ($1, $2, $3::date, ($3::date + time '13:00') AT TIME ZONE $4, 'on_sale', 'confirmed')
         RETURNING id`,
        [daySlug, row.venue_id, onDate, row.timezone],
      );
      const dayId = Number(ins.rows[0]!.id);
      await client.query(
        `INSERT INTO race_day_stands (race_day_id, stand_id, venue_id, price_minor, currency)
         SELECT $1, stand_id, venue_id, price_minor, currency FROM race_day_stands WHERE race_day_id = $2`,
        [dayId, row.id],
      );
      await client.query('COMMIT');
      return { dayId, daySlug };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  });
}

async function retireFreshBallotDay(dayId: number): Promise<void> {
  await withDb(async (client) => {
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
    await client.query(`UPDATE orders SET status = 'expired' WHERE race_day_id = $1 AND status = 'pending'`, [dayId]);
    await client.query(`UPDATE race_days SET status = 'finished', gate_open = false WHERE id = $1`, [dayId]);
  });
}

async function assertPaidBallotOrderInDb(orderCode: string): Promise<void> {
  await withDb(async (client) => {
    const ord = await client.query<{ id: number; status: string }>(
      'SELECT id, status FROM orders WHERE code = $1',
      [orderCode],
    );
    expect(ord.rows[0]?.status).toBe('paid');
    const tix = await client.query<{ status: string }>(
      'SELECT status FROM tickets WHERE order_id = $1',
      [ord.rows[0]!.id],
    );
    expect(tix.rows.map((r) => r.status)).toEqual(['valid', 'valid']);
  });
}

async function openBallotForEntry(slug: string): Promise<number> {
  return withDb(async (client) => {
    const r = await client.query<{ id: number }>(
      `UPDATE lotteries SET status = 'open', registration_opens_at = clock_timestamp() - interval '1 hour'
       WHERE race_day_id = (SELECT id FROM race_days WHERE slug = $1) RETURNING id`,
      [slug],
    );
    return Number(r.rows[0]!.id);
  });
}

async function moveBallotPastClose(lotteryId: number): Promise<void> {
  await withDb(async (client) => {
    await client.query(
      `UPDATE lotteries SET registration_closes_at = clock_timestamp() - interval '1 minute' WHERE id = $1`,
      [lotteryId],
    );
  });
}

async function createAndOpenBallotAsAdmin(browser: Browser, daySlug: string) {
  const adminCtx = await browser.newContext();
  const adminPage = await adminCtx.newPage();
  const adminCreds = randomAccount('baladm');
  await signUpVerifyAndSignIn(adminPage, adminCreds);
  grantAdminCli(adminCreds.email);

  await adminPage.goto(`/admin/race-days/${daySlug}`);
  const ballotSection = adminPage.locator('section[aria-labelledby="race-day-ballot-heading"]');
  await expect(ballotSection).toContainText('switches this race day to ballot-only');
  await ballotSection.getByRole('button', { name: 'Create ballot' }).click();
  await expect(ballotSection.locator('[role="status"]')).toContainText('Ballot created');
  await expect(ballotSection).toContainText('never shown before the draw runs');
  const lotteryId = await openBallotForEntry(daySlug);
  return { adminCtx, adminPage, ballotSection, lotteryId };
}

async function enterWithdrawAndReenter(custPage: Page, daySlug: string): Promise<void> {
  await custPage.goto(`/race-days/${daySlug}`);
  await expect(custPage.locator('#seat-selection')).toHaveCount(0);
  await expect(custPage.getByText('Entering costs nothing')).toBeVisible();
  await expect(custPage.getByRole('link', { name: 'Enter the ballot' })).toBeVisible();
  await expect(custPage.getByRole('link', { name: 'Choose seats' })).toHaveCount(0);
  await shoot(custPage, 'entry');
  await custPage.getByLabel('Number of tickets').selectOption('2');
  await custPage.getByRole('button', { name: 'Submit entry' }).click();
  await expect(custPage.getByRole('heading', { name: 'You are entered in this ballot' })).toBeVisible();

  await custPage.goto('/ballot');
  await expect(custPage.getByText('Waiting for draw')).toBeVisible();
  await custPage.locator('summary', { hasText: 'Withdraw entry' }).click();
  await custPage.getByRole('button', { name: 'Confirm withdrawal' }).click();
  await expect(custPage.getByText('Your entry has been withdrawn')).toBeVisible();

  await custPage.goto(`/race-days/${daySlug}`);
  await custPage.getByLabel('Number of tickets').selectOption('2');
  await custPage.getByRole('button', { name: 'Submit entry' }).click();
  await expect(custPage.getByRole('heading', { name: 'You are entered in this ballot' })).toBeVisible();
}

/** Pictures for a person to look at; only taken when a folder is given. */
async function shoot(page: Page, name: string): Promise<void> {
  const dir = process.env.BALLOT_SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

test.beforeEach(() => resetBallotDay(DAY_SLUG));
test.afterEach(() => resetBallotDay(DAY_SLUG));

test('admin creates ballot, customer enters and withdraws, admin draws, winner pays, proof verifies', async ({ browser }) => {
  test.setTimeout(120_000);
  const freshDay = await createFreshBallotDay(DAY_SLUG);
  let adminCtx: BrowserContext | undefined;
  let custCtx: BrowserContext | undefined;
  try {
    const admin = await createAndOpenBallotAsAdmin(browser, freshDay.daySlug);
    adminCtx = admin.adminCtx;
    custCtx = await browser.newContext();
    await createVerifiedSession(custCtx, randomCreds('balcust'));
    const custPage = await custCtx.newPage();

    await enterWithdrawAndReenter(custPage, freshDay.daySlug);
    await moveBallotPastClose(admin.lotteryId);

    await admin.adminPage.reload();
    await admin.ballotSection.locator('summary', { hasText: 'Close and draw ballot' }).click();
    await expect(admin.ballotSection).toContainText('Drawing cannot be undone');
    await shoot(admin.adminPage, 'admin');
    await admin.ballotSection.getByRole('button', { name: 'Confirm draw now' }).click();
    await expect(admin.ballotSection.locator('[role="status"]')).toContainText('Draw complete');

    await custPage.goto('/ballot');
    await shoot(custPage, 'my-entries');
    await custPage.getByRole('link', { name: 'Pay now' }).click();
    await expect(custPage.getByText('You won this ballot')).toBeVisible();
    await shoot(custPage, 'winner');
    await waitHydrated(custPage);
    await selectSeatOnMap(custPage, 'C5');
    await selectSeatOnMap(custPage, 'C6');
    await clickHoldAndWaitBar(custPage);
    await custPage.getByTestId('hold-bar').getByRole('link', { name: /checkout/i }).click();
    await expect(custPage).toHaveURL(/\/checkout\//);

    const orderCode = new URL(custPage.url()).pathname.split('/').pop()!;
    await custPage.getByTestId('checkout-pay-button').click();
    await expect(custPage).toHaveURL(/\/pay\/simulator\//, { timeout: 20_000 });
    await custPage.locator('button[name="outcome"][value="succeeded"]').click();
    await expect(custPage).toHaveURL(new RegExp(`/orders/${orderCode}`), { timeout: 20_000 });
    await expect(custPage.locator('#order-tickets-heading')).toBeVisible({ timeout: 20_000 });
    await expect(custPage.locator('a[href*="/api/tickets/"]')).toHaveCount(2);
    await assertPaidBallotOrderInDb(orderCode);

    await custPage.goto(`/ballot/${admin.lotteryId}/proof`);
    await expect(custPage.getByText('Verified: calculation matches commitment')).toBeVisible();
    await custPage.getByRole('button', { name: 'Verify draw' }).click();
    await expect(custPage.getByText('Verified in your browser')).toBeVisible();
    await shoot(custPage, 'proof');
    expect((await custPage.locator('main').textContent()) ?? '').not.toContain('@');
  } finally {
    try {
      await Promise.all([custCtx?.close(), adminCtx?.close()]);
    } finally {
      await retireFreshBallotDay(freshDay.dayId);
    }
  }
});

async function seedNoJsDrawnProof(dayId: number): Promise<number> {
  const seed = 'c'.repeat(64);
  const commit = crypto.createHash('sha256').update(seed, 'utf8').digest('hex');
  const digest = crypto.createHash('sha256').update('', 'utf8').digest('hex');
  return withDb(async (client) => {
    const standRes = await client.query<{ stand_id: number; cap: number }>(
      `SELECT rds.stand_id, count(s.id)::int AS cap
       FROM race_day_stands rds LEFT JOIN seats s ON s.stand_id = rds.stand_id
       WHERE rds.race_day_id = $1 GROUP BY rds.stand_id ORDER BY rds.stand_id LIMIT 1`,
      [dayId],
    );
    const caps = JSON.stringify({ [String(standRes.rows[0]!.stand_id)]: Number(standRes.rows[0]!.cap) });
    const ins = await client.query<{ id: number }>(
      `INSERT INTO lotteries (
         race_day_id, status, registration_opens_at, registration_closes_at,
         claim_window_hours, claim_ends_at, seed_commitment, seed_secret_ciphertext,
         seed_revealed, entries_digest, stand_capacities, drawn_at, drawn_by_actor_id, is_demo
       ) VALUES (
         $1, 'completed', clock_timestamp() - interval '3 days', clock_timestamp() - interval '2 days',
         48, clock_timestamp() - interval '1 hour', $2,
         'v1:000000000000000000000000:00000000000000000000000000000000:00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000',
         $3, $4, $5::jsonb, clock_timestamp() - interval '2 days', 'system:jobs', false
       ) RETURNING id`,
      [dayId, commit, seed, digest, caps],
    );
    return Number(ins.rows[0]!.id);
  });
}

test('ballot entry form, error summary, and proof verification work without JavaScript', async ({ browser }) => {
  const dayId = await withDb(async (client) => {
    const day = await client.query<{ id: number }>('SELECT id FROM race_days WHERE slug = $1', [DAY_SLUG]);
    await client.query(
      `INSERT INTO lotteries (race_day_id, status, registration_opens_at, registration_closes_at, claim_window_hours, seed_commitment, seed_secret_ciphertext, is_demo)
       VALUES ($1, 'open', clock_timestamp() - interval '1 hour', clock_timestamp() + interval '1 day', 48, $2, 'v1:000000000000000000000000:00000000000000000000000000000000:00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000', false)`,
      [day.rows[0]!.id, 'c'.repeat(64)],
    );
    return Number(day.rows[0]!.id);
  });

  const signedIn = await browser.newContext();
  await createVerifiedSession(signedIn, randomCreds('balnojs'));
  const noJsCtx = await browser.newContext({
    javaScriptEnabled: false,
    storageState: await signedIn.storageState(),
  });
  const page = await noJsCtx.newPage();

  // Trigger real server-side refusal after ballot closes, confirming error summary renders without JS.
  await page.goto(`/race-days/${DAY_SLUG}`);
  await page.getByLabel('Number of tickets').selectOption('3');
  await withDb(async (client) => {
    await client.query(`UPDATE lotteries SET registration_closes_at = clock_timestamp() - interval '1 minute' WHERE race_day_id = $1`, [dayId]);
  });
  await page.getByRole('button', { name: 'Submit entry' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toBeVisible();
  await withDb(async (client) => {
    await client.query(`UPDATE lotteries SET registration_closes_at = clock_timestamp() + interval '1 day' WHERE race_day_id = $1`, [dayId]);
  });

  await page.goto(`/race-days/${DAY_SLUG}`);
  await page.getByLabel('Number of tickets').selectOption('3');
  await page.getByRole('button', { name: 'Submit entry' }).click();
  await expect(page.getByRole('heading', { name: 'You are entered in this ballot' })).toBeVisible();

  await page.goto('/ballot');
  await expect(page.getByText('Waiting for draw')).toBeVisible();
  await page.locator('summary', { hasText: 'Withdraw entry' }).click();
  await page.getByRole('button', { name: 'Confirm withdrawal' }).click();
  await expect(page.getByText('Your entry has been withdrawn')).toBeVisible();

  await withDb(async (client) => {
    await client.query('DELETE FROM lottery_entries WHERE race_day_id = $1', [dayId]);
    await client.query('DELETE FROM lotteries WHERE race_day_id = $1', [dayId]);
  });
  const proofId = await seedNoJsDrawnProof(dayId);
  await page.goto(`/ballot/${proofId}/proof`);
  await expect(page.getByText('Verified: calculation matches commitment')).toBeVisible();

  await noJsCtx.close();
  await signedIn.close();
});

test('keyboard users can tab through the ballot form and submit', async ({ browser }) => {
  await withDb(async (client) => {
    const day = await client.query<{ id: number }>('SELECT id FROM race_days WHERE slug = $1', [DAY_SLUG]);
    await client.query(
      `INSERT INTO lotteries (race_day_id, status, registration_opens_at, registration_closes_at, claim_window_hours, seed_commitment, seed_secret_ciphertext, is_demo)
       VALUES ($1, 'open', clock_timestamp() - interval '1 hour', clock_timestamp() + interval '1 day', 48, $2, 'v1:000000000000000000000000:00000000000000000000000000000000:00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000', false)`,
      [day.rows[0]!.id, 'd'.repeat(64)],
    );
  });

  const ctx = await browser.newContext();
  await createVerifiedSession(ctx, randomCreds('balkey'));
  const page = await ctx.newPage();
  await page.goto(`/race-days/${DAY_SLUG}`);

  await page.getByLabel('Preferred stand').focus();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Number of tickets')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Submit entry' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'You are entered in this ballot' })).toBeVisible();
  await ctx.close();
});
