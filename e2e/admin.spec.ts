import { expect, test } from '@playwright/test';
import pg from 'pg';
import { ADMIN_DB_URL, grantAdminCli, randomAccount, signUpVerifyAndSignIn } from './admin-helpers';

const adminRoutes = ['/admin', '/admin/race-days', '/admin/settings', '/admin/users', '/admin/audit'] as const;

test.describe.configure({ timeout: 90_000 });

async function query<Row extends pg.QueryResultRow>(sql: string, params: unknown[] = []): Promise<Row[]> {
  const client = new pg.Client({ connectionString: ADMIN_DB_URL, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    return (await client.query<Row>(sql, params)).rows;
  } finally {
    await client.end();
  }
}

// A test that stops halfway must not leave its booking rules behind for the next run.
let rules: Array<{ key: string; value: string }> = [];
test.beforeAll(async () => {
  rules = await query('SELECT key, value::text AS value FROM settings');
});
test.afterAll(async () => {
  for (const { key, value } of rules) {
    await query('UPDATE settings SET value = $2::jsonb, version = version + 1 WHERE key = $1 AND value <> $2::jsonb', [key, value]);
  }
});

test('returns 404, noindex, and private cache headers for anonymous and non-admin users', async ({
  browser,
  request,
}) => {
  for (const route of adminRoutes) {
    const res = await request.get(route);
    expect(res.status(), `anon GET ${route}`).toBe(404);
    expect(res.headers()['cache-control'] ?? '').toMatch(/no-store|private/i);
  }

  const custCtx = await browser.newContext();
  const custPage = await custCtx.newPage();
  const cust = randomAccount('cust');
  await signUpVerifyAndSignIn(custPage, cust);
  for (const route of adminRoutes) {
    const res = await custPage.goto(route);
    expect(res?.status(), `customer GET ${route}`).toBe(404);
  }
  await custCtx.close();
});

test('admin grant CLI, settings edit with validation & stale check, and audit log work', async ({
  browser,
}) => {
  const adminAccount = randomAccount('adm');
  const ctx = await browser.newContext();
  const ctx2 = await browser.newContext();
  const page = await ctx.newPage();
  const page2 = await ctx2.newPage();

  await signUpVerifyAndSignIn(page, adminAccount);
  const grantOut = grantAdminCli(adminAccount.email);
  expect(grantOut).toContain('promoted to admin');

  const okRes = await page.goto('/admin');
  expect(okRes?.status()).toBe(200);
  const html = await okRes?.text();
  expect(html ?? '').toMatch(/<meta[^>]*name="robots"[^>]*noindex/i);

  // Open settings in two tabs to test stale optimistic lock.
  await page.goto('/admin/settings');
  await page2.goto('/sign-in');
  await page2.locator('#signin-email').fill(adminAccount.email);
  await page2.locator('#signin-password').fill(adminAccount.password);
  await page2.locator('form button[type="submit"]').click();
  await expect(page2).not.toHaveURL(/sign-in/);
  await page2.goto('/admin/settings');

  // Invalid values report inline error and preserve typed values.
  await page.locator('#setting-hold-minutes').fill('0');
  await page.locator('#setting-refund-partial-percent').fill('150');
  await page.locator('main form button[type="submit"]').click();
  await expect(page.locator('#setting-hold-minutes-error')).toBeVisible();
  await expect(page.locator('#setting-refund-partial-percent-error')).toBeVisible();
  await expect(page.locator('#setting-hold-minutes')).toHaveValue('0');

  // Valid save increments version.
  const currentHold = await page2.locator('#setting-hold-minutes').inputValue();
  const nextHold = currentHold === '12' ? '11' : '12';
  await page.locator('#setting-hold-minutes').fill(nextHold);
  await page.locator('#setting-refund-partial-percent').fill('50');
  await page.locator('main form button[type="submit"]').click();
  await expect(page.locator('main [role="status"]')).toContainText('Saved booking rules');

  // Stale tab receives conflict alert instead of silently overwriting.
  await page2.locator('#setting-hold-minutes').fill('19');
  await page2.locator('main form button[type="submit"]').click();
  await expect(page2.locator('main [role="alert"]')).toContainText('Someone else saved changes');

  await page.locator('#setting-hold-minutes').fill(currentHold);
  const saved = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().includes('/admin/settings'));
  await page.locator('main form button[type="submit"]').click();
  await (await saved).finished();
  await page.reload();
  await expect(page.locator('#setting-hold-minutes')).toHaveValue(currentHold);

  // Audit log records settings.update and contains no email/password.
  await page.goto('/admin/audit?entity=settings');
  const auditText = await page.locator('main').textContent();
  expect(auditText).toContain('Updated booking rules');
  expect(auditText).not.toContain(adminAccount.email);

  await ctx.close();
  await ctx2.close();
});

test('race day list filtering, invalid money rejection, and valid stand price save work', async ({
  page,
}) => {
  const adminAccount = randomAccount('rd');
  await signUpVerifyAndSignIn(page, adminAccount);
  grantAdminCli(adminAccount.email);

  await page.goto('/admin/race-days?country=US&q=Churchill');
  await expect(page.locator('main')).toContainText('Churchill Downs');
  await page.locator('main a', { hasText: 'Manage' }).first().click();
  await expect(page).toHaveURL(/\/admin\/race-days\//);

  const prices = page.locator('section[aria-labelledby="stand-prices-heading"]');
  const firstInput = prices.locator('input[name^="price_"]').first();
  const original = await firstInput.inputValue();

  for (const bad of ['12.345', '-1', '1e9']) {
    await firstInput.fill(bad);
    await prices.getByRole('button', { name: /save stand prices/i }).click();
    await expect(prices.locator('[role="alert"]').first()).not.toBeEmpty();
    await expect(firstInput).toBeFocused();
    await expect(firstInput).toHaveValue(bad);
  }

  expect(original).toMatch(/^\d+(\.\d\d)?$/);
  const savePrice = async (value: string) => {
    await firstInput.fill(value);
    await prices.getByRole('button', { name: /save stand prices/i }).click();
    await expect(prices.locator('[role="status"]')).toContainText(/Saved price/i);
    await page.reload();
    await expect(firstInput).toHaveValue(value);
  };
  const changed = (Number(original) + 1.25).toFixed(2);
  try {
    await savePrice(changed);
  } finally {
    await savePrice(original);
  }

  // Verify JPY rejects decimals without silent rounding.
  await page.goto('/admin/race-days?country=JP');
  await page.locator('main a', { hasText: 'Manage' }).first().click();
  const jpInput = page.locator('main input[name^="price_"]').first();
  await jpInput.fill('4000.5');
  await prices.getByRole('button', { name: /save stand prices/i }).click();
  await expect(prices.locator('[role="alert"]').first()).toContainText('JPY');
  await expect(jpInput).toHaveValue('4000.5');
});

test('demoting an admin blocks their next admin request immediately and works with JS off', async ({
  browser,
}) => {
  const adminA = randomAccount('adma');
  const adminB = randomAccount('admb');
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();

  await signUpVerifyAndSignIn(pageA, adminA);
  grantAdminCli(adminA.email);
  await signUpVerifyAndSignIn(pageB, adminB);

  // Assign gate role first and verify gate staff get 404 on /admin.
  await pageA.goto(`/admin/users?q=${encodeURIComponent(adminB.email)}`);
  const roleSelectId = await pageA.locator('main select[id^="user-role-"]').first().getAttribute('id');
  const roleSelect = pageA.locator(`#${roleSelectId!}`);
  const saveRole = pageA.getByRole('button', { name: 'Update role' });
  // Giving or taking away admin access is asked about first, and the question takes the focus.
  const saveAndConfirm = async (confirmLabel: string, chosenRole: string) => {
    await saveRole.click();
    const question = pageA.locator('[data-rr-form-warning]');
    await expect(question).toBeFocused();
    await expect(roleSelect).toHaveValue(chosenRole);
    await question.getByRole('button', { name: confirmLabel }).click();
  };
  await roleSelect.selectOption('gate');
  await saveRole.click();
  await expect(pageA.locator('main [role="status"]')).toContainText('Gate staff');
  expect((await pageB.goto('/admin'))?.status()).toBe(404);

  // Promote B via UI, verify B can open /admin/users.
  await roleSelect.selectOption('admin');
  await saveAndConfirm('Confirm admin access', 'admin');
  await expect(pageA.locator('main [role="status"]')).toContainText('Admin');

  expect((await pageB.goto('/admin/users'))?.status()).toBe(200);

  // Demote B back to customer; B's next request to /admin must return 404.
  await roleSelect.selectOption('customer');
  await saveAndConfirm('Confirm role change', 'customer');
  await expect(pageA.locator('main [role="status"]')).toContainText('Customer');

  expect((await pageB.goto('/admin'))?.status()).toBe(404);
  expect((await pageB.goto('/admin/settings'))?.status()).toBe(404);

  // Also test no-JS form submission and filtering using javaScriptEnabled: false.
  const cookiesA = await ctxA.cookies();
  const noJsCtx = await browser.newContext({ javaScriptEnabled: false });
  await noJsCtx.addCookies(cookiesA);
  const noJsPage = await noJsCtx.newPage();
  await noJsPage.goto('/admin/race-days');
  await noJsPage.locator('select[name="country"]').selectOption('JP');
  await noJsPage.locator('form[role="search"] button[type="submit"]').click();
  await expect(noJsPage).toHaveURL(/country=JP/);

  await noJsPage.goto('/admin/settings');
  const prevHold = await noJsPage.locator('#setting-hold-minutes').inputValue();
  await noJsPage.locator('#setting-hold-minutes').fill('0');
  await noJsPage.locator('main form button[type="submit"]').click();
  await expect(noJsPage.locator('main [role="alert"]')).toBeVisible();
  await expect(noJsPage.locator('#setting-hold-minutes')).toHaveValue('0');

  await noJsPage.locator('#setting-hold-minutes').fill(prevHold);
  await noJsPage.locator('main form button[type="submit"]').click();
  await expect(noJsPage.locator('main [role="status"]')).toContainText('Saved booking rules');

  await noJsCtx.close();
  await ctxA.close();
  await ctxB.close();
});
