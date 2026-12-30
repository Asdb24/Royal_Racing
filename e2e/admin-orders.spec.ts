import { expect, test } from '@playwright/test';
import {
  grantAdminCli,
  randomAccount,
  retireSeededDays,
  seedOpsFixtureForEmail,
  signUpVerifyAndSignIn,
  withOpsDb,
} from './ops-fixtures';
import { extractPdfText } from './support/pdf-text';

test.describe.configure({ timeout: 120_000 });

test.afterEach(retireSeededDays);

async function assertAmountChangedFlow(
  page: import('@playwright/test').Page,
  buyerEmail: string,
) {
  const fxAmt = await seedOpsFixtureForEmail(buyerEmail, 'amt1');
  await withOpsDb(async (client) => {
    await client.query(
      `UPDATE tickets SET status = 'valid', cancelled_at = NULL WHERE code = $1`,
      [fxAmt.cancelledTicketCode],
    );
    await client.query(
      `UPDATE orders SET status = 'paid' WHERE id = $1`,
      [fxAmt.orderId],
    );
  });
  await page.goto(`/admin/orders/${fxAmt.orderCode}`);
  await withOpsDb(async (client) => {
    await client.query(
      `UPDATE tickets SET status = 'cancelled', cancelled_at = now() WHERE code = $1`,
      [fxAmt.cancelledTicketCode],
    );
    await client.query(
      `UPDATE orders SET status = 'partially_refunded' WHERE id = $1`,
      [fxAmt.orderId],
    );
  });
  await page.locator('#order-refund-note').fill('Amount changed test');
  await page.locator('main form button[type="submit"]').click();
  await expect(page.locator('main [role="alert"]')).toContainText(/changed/i);
  await page.locator('main form button[type="submit"]').click();
  await expect(page.locator('main [role="status"]')).toContainText(/queued successfully/i);
}

test('admin searches orders, views full timeline, downloads invoice PDF, and refunds with internal note isolation', async ({
  page,
}) => {
  const admin = randomAccount('ordadm');
  const buyer = randomAccount('ordbuy');
  const secretNote = `INTERNAL-SECRET-${Date.now()}`;
  const consoleErrors: string[] = [];
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => consoleErrors.push(err.message));

  await signUpVerifyAndSignIn(page, buyer);
  const fx = await seedOpsFixtureForEmail(buyer.email, 'ord1');
  await page.context().clearCookies();
  await signUpVerifyAndSignIn(page, admin);
  grantAdminCli(admin.email);

  await page.goto(`/admin/orders?q=${fx.orderCode}`);
  await expect(page.locator('main')).toContainText(fx.orderCode);
  await page.goto(`/admin/orders?q=${encodeURIComponent(buyer.email)}`);
  await expect(page.locator('main')).toContainText(fx.orderCode);
  await page.goto(`/admin/orders?q=${encodeURIComponent(buyer.name)}`);
  await expect(page.locator('main')).toContainText(fx.orderCode);
  await page.goto(`/admin/orders?status=partially_refunded&raceDay=${fx.raceDaySlug}`);
  await expect(page.locator('main')).toContainText(fx.orderCode);

  await page.goto(`/admin/orders/${fx.orderCode}`);
  await expect(page.locator('main')).toContainText(fx.validTicketCode);
  const pdfHref = await page.locator('main a[href*="/api/invoices/"]').first().getAttribute('href');
  const pdfRes = await page.request.get(pdfHref!);
  expect(pdfRes.status()).toBe(200);
  expect(pdfRes.headers()['content-type']).toContain('application/pdf');

  await page.locator('#order-refund-note').fill('   ');
  await page.locator('main form button[type="submit"]').click();
  await expect(page.locator('main [role="alert"]')).toBeVisible();
  await assertAmountChangedFlow(page, buyer.email);

  await page.goto(`/admin/orders/${fx.orderCode}`);
  await page.locator('#order-refund-note').fill(secretNote);
  await page.locator('main form button[type="submit"]').click();
  await expect(page.locator('main [role="status"]')).toContainText(/queued successfully/i);
  await expect(page.locator('main')).toContainText(secretNote);

  await page.goto('/admin/audit?entity=order');
  await expect(page.locator('main')).toContainText(secretNote);

  await page.goto(`/admin/orders/${fx.orderCode}`);
  const allPdfLinks = await page.locator('main a[href*="/api/invoices/"]').all();
  expect(allPdfLinks.length).toBeGreaterThanOrEqual(2);
  for (const link of allPdfLinks) {
    const resp = await page.request.get((await link.getAttribute('href'))!);
    expect(resp.status()).toBe(200);
    const words = await extractPdfText(await resp.body());
    expect(words).toContain(fx.orderCode);
    expect(words).not.toContain(secretNote);
  }
  expect(consoleErrors).toEqual([]);
});

test('admin cancels race day with preview & venue confirmation, retries recovery items, and blocks premature finished', async ({
  browser,
}) => {
  const admin = randomAccount('cxladm');
  const buyer = randomAccount('cxlbuy');
  const ctx = await browser.newContext();
  const page = await ctx.newPage();

  await signUpVerifyAndSignIn(page, buyer);
  const fx = await seedOpsFixtureForEmail(buyer.email, 'cxl1');

  await ctx.clearCookies();
  await signUpVerifyAndSignIn(page, admin);
  grantAdminCli(admin.email);

  // Verify closed -> finished is blocked before firstRaceAt.
  await withOpsDb(async (client) => {
    await client.query(`UPDATE race_days SET status = 'closed' WHERE id = $1`, [fx.otherDayId]);
  });
  await page.goto(`/admin/race-days/${fx.otherDaySlug}`);
  await expect(page.locator('main')).toContainText('the first race has not started');
  await page.locator('summary', { hasText: 'Mark as finished' }).click();
  await page.getByRole('button', { name: 'Confirm finish race day' }).click();
  const statusPanel = page.locator('section[aria-labelledby="race-day-status-heading"]');
  await expect(statusPanel.locator('[role="alert"]').first()).toContainText(/before the first race/i);

  // Recovery page shows plain-language explanations and retry buttons work.
  await page.goto('/admin/recovery');
  await expect(page.locator('main')).toContainText(fx.orderCode);
  await page.locator(`main form:has(input[name="refundId"][value="${fx.failedRefundId}"]) button[type="submit"]`).click();
  await expect(page.locator('section[aria-labelledby="failed-refunds-heading"] [role="status"]')).toContainText(/re-queued/i);
  await page.locator(`main form:has(input[name="jobId"][value="${fx.deadJobId}"]) button[type="submit"]`).click();
  await expect(page.locator('section[aria-labelledby="dead-jobs-heading"] [role="status"]')).toContainText(/re-queued/i);

  // Cancel race day: wrong venue confirmation rejected; correct name + note succeeds.
  await page.goto(`/admin/race-days/${fx.raceDaySlug}/cancel`);
  await expect(page.locator('main')).toContainText('JPY');
  await page.locator('#cancel-venue-confirm').fill('Wrong Track Name');
  await page.locator('#cancel-race-day-note').fill('Severe storm warning');
  await page.locator('main form button[type="submit"]').click();
  await expect(page.locator('#cancel-venue-confirm-error')).toBeVisible();
  await expect(page.locator('#cancel-venue-confirm')).toBeFocused();

  await page.locator('#cancel-venue-confirm').fill(fx.venueNameEn);
  await page.locator('#cancel-race-day-note').fill('Severe storm warning');
  await page.locator('main form button[type="submit"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('main [role="status"]')).toContainText(/Cancellation completed/i);
  const after = await withOpsDb((client) =>
    client.query<{ status: string; gate_open: boolean; refund: string }>(
      `SELECT rd.status, rd.gate_open, o.status AS refund FROM race_days rd JOIN orders o ON o.race_day_id = rd.id WHERE rd.id = $1`,
      [fx.raceDayId],
    ),
  );
  expect(after.rows).toEqual([{ status: 'cancelled', gate_open: false, refund: 'refunded' }]);

  // No-JS search on /admin/orders works with javaScriptEnabled: false.
  const cookies = await ctx.cookies();
  const noJsCtx = await browser.newContext({ javaScriptEnabled: false });
  await noJsCtx.addCookies(cookies);
  const noJsPage = await noJsCtx.newPage();
  await noJsPage.goto('/admin/orders');
  await noJsPage.locator('input[name="q"]').fill(fx.orderCode);
  await noJsPage.locator('form[role="search"] button[type="submit"]').click();
  await expect(noJsPage).toHaveURL(new RegExp(`q=${fx.orderCode}`));
  await expect(noJsPage.locator('main')).toContainText(fx.orderCode);

  await noJsCtx.close();
  await ctx.close();
});
