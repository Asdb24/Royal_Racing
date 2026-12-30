import { expect, test } from '@playwright/test';
import { createVerifiedUserViaAuth, openPayDb } from './checkout-support';
import { createStaffActor, holdFirstBundleSeat, payOpenCheckout, seedBundle } from './support/bundle-fixture';
import { insertWaitlistEntry, resetWaitlistDay, sellOutStand, WAITLIST_STAND } from './support/waitlist-fixture';

const NOT_ALONE = 'Bundle tickets cannot be sent or cancelled individually.';

test('a visitor finds a bundle on a race day, buys it and cancels the whole bundle', async ({ page }) => {
  test.setTimeout(120_000);
  const payDb = await openPayDb();
  try {
    const bundle = await seedBundle(payDb, ['nakayama-2027-09-05', 'nakayama-2027-09-12'], 'Autumn Double');
    await createVerifiedUserViaAuth(page, payDb.pool, { prefix: 'pkg-flow' });

    await page.goto('/race-days/nakayama-2027-09-05');
    await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
    await expect(page.getByRole('heading', { name: 'Included in a multi-day bundle' })).toBeVisible();
    await page.getByRole('link', { name: 'View bundle Autumn Double' }).click();
    await expect(page).toHaveURL(new RegExp(`/packages/${bundle.slug}$`));
    await expect(page.getByRole('heading', { level: 1, name: 'Autumn Double' })).toBeVisible();

    await holdFirstBundleSeat(page);
    await expect(page.getByText('Multi-day bundle').first()).toBeVisible();
    const orderCode = await payOpenCheckout(page);
    await expect(page.getByText(NOT_ALONE).first()).toBeVisible();

    await page.goto('/tickets');
    await expect(page.locator('[data-ticket-code]')).toHaveCount(2);
    await expect(page.getByText(NOT_ALONE)).toHaveCount(2);
    await expect(page.getByRole('link', { name: 'Send this ticket' })).toHaveCount(0);
    await page.getByRole('link', { name: 'Cancel entire bundle' }).first().click();

    await expect(page).toHaveURL(new RegExp(`/tickets/bundle/${orderCode}/cancel$`));
    await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
    await expect(page.getByText('Refund rate (100%) is calculated from the earliest active race day')).toBeVisible();
    await page.getByRole('button', { name: /Confirm bundle cancellation/ }).click();
    const done = page.getByRole('heading', { name: 'Bundle cancelled' });
    await expect(done).toBeVisible({ timeout: 20_000 });
    await expect(done).toBeFocused();

    const tickets = await payDb.pool.query<{ status: string }>(
      'SELECT t.status FROM tickets t JOIN orders o ON o.id = t.order_id WHERE o.code = $1',
      [orderCode],
    );
    expect(tickets.rows.map((row) => row.status)).toEqual(['cancelled', 'cancelled']);
  } finally {
    await payDb.pool.end();
  }
});

test('a bundle can be held and cancelled without JavaScript', async ({ browser, page }) => {
  test.setTimeout(120_000);
  const payDb = await openPayDb();
  try {
    const bundle = await seedBundle(payDb, ['nakayama-2027-09-19', 'nakayama-2027-09-26'], 'Plain Double');
    await createVerifiedUserViaAuth(page, payDb.pool, { prefix: 'pkg-nojs' });
    const context = await browser.newContext({
      javaScriptEnabled: false,
      storageState: await page.context().storageState(),
    });
    try {
      const plain = await context.newPage();
      await plain.goto(`/packages/${bundle.slug}`);
      await holdFirstBundleSeat(plain);

      await page.goto(plain.url());
      await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
      const orderCode = await payOpenCheckout(page);

      await plain.goto(`/tickets/bundle/${orderCode}/cancel`);
      await plain.getByRole('button', { name: /Confirm bundle cancellation/ }).click();
      await expect(plain.getByRole('heading', { name: 'Bundle cancelled' })).toBeVisible({ timeout: 20_000 });
    } finally {
      await context.close();
    }
  } finally {
    await payDb.pool.end();
  }
});

test('a stand with a waiting list is not sold as part of a bundle', async ({ page }) => {
  test.setTimeout(90_000);
  const payDb = await openPayDb();
  const queuedDay = 'nakayama-2027-12-04';
  try {
    await resetWaitlistDay(queuedDay);
    const bundle = await seedBundle(payDb, [queuedDay, 'nakayama-2027-12-05'], 'Queue Double');
    const day = await sellOutStand(queuedDay, 2);
    const waiting = await createStaffActor(payDb.pool);
    await createVerifiedUserViaAuth(page, payDb.pool, { prefix: 'pkg-queue' });

    await page.goto(`/packages/${bundle.slug}?stand=${WAITLIST_STAND}`);
    await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
    await page.locator('input[type="checkbox"][name="seatId"]:enabled').first().check();
    await insertWaitlistEntry(day, waiting.email, 'waiting');
    await page.getByRole('button', { name: 'Hold bundle seats' }).click();
    await expect(page.getByRole('alert').getByText('People are currently waiting for tickets in')).toBeVisible();

    await page.reload();
    await expect(page.getByRole('heading', { name: 'This stand has a waiting list' })).toBeVisible();
    await expect(page.locator('input[name="seatId"]')).toHaveCount(0);
    await page.getByRole('link', { name: /^Choose / }).first().click();
    await expect(page.locator('input[name="seatId"]').first()).toBeVisible();
  } finally {
    await payDb.pool.end();
    await resetWaitlistDay(queuedDay);
  }
});

test('staff create a bundle, choose its days and open it for sale', async ({ page }) => {
  test.setTimeout(120_000);
  const { pool } = await openPayDb();
  const slug = `e2e-staff-${Date.now()}`;
  try {
    const user = await createVerifiedUserViaAuth(page, pool, { prefix: 'pkg-staff' });
    await pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [user.id]);

    await page.goto('/admin/packages/new');
    await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
    await page.getByLabel('Racecourse').selectOption({ label: 'Hanshin Racecourse' });
    await page.getByLabel('Page address').fill(slug);
    await page.getByLabel('Name (English)').fill('Staff Double');
    await page.getByLabel('Name (Japanese)').fill('スタッフ2日間');
    await page.getByLabel('Name (Vietnamese)').fill('Gói nhân viên');
    await page.getByLabel('Discount (%)').fill('7.555');
    await page.getByRole('button', { name: 'Create draft bundle' }).click();
    await expect(page.locator('#pkg-discount')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByLabel('Name (English)')).toHaveValue('Staff Double');

    await page.getByLabel('Discount (%)').fill('7.5');
    await page.getByRole('button', { name: 'Create draft bundle' }).click();
    await page.getByRole('link', { name: 'Manage new bundle' }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/packages/${slug}$`));

    await page.getByRole('checkbox', { name: /September 18, 2027/ }).check();
    await page.getByRole('checkbox', { name: /September 20, 2027/ }).check();
    await page.getByRole('button', { name: 'Save race days' }).click();
    await expect(page.getByText('Bundle race days updated.')).toBeVisible();
    await page.getByRole('button', { name: 'Open for sale' }).click();
    await expect(page.getByText('Bundle status updated.')).toBeVisible();

    await page.goto(`/packages/${slug}`);
    await expect(page.getByText('7.5% bundle discount')).toBeVisible();
  } finally {
    try {
      await pool.query("UPDATE packages SET status = 'closed' WHERE slug = $1", [slug]);
    } finally {
      await pool.end();
    }
  }
});
