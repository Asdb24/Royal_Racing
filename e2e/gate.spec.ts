import { expect, test } from '@playwright/test';
import { startSmtpCatcher, type SmtpCatcher } from './account-smtp';
import {
  grantAdminCli,
  randomAccount,
  seedOpsFixtureForEmail,
  signUpVerifyAndSignIn,
  withOpsDb,
} from './ops-fixtures';

let smtp: SmtpCatcher;

test.describe.configure({ timeout: 120_000 });

test.beforeAll(async () => {
  smtp = await startSmtpCatcher(10259, 10260);
});

test.afterAll(async () => {
  await smtp?.close();
});

test('gate permissions, camera Permissions-Policy scoping, and 404 isolation', async ({
  browser,
  request,
}) => {
  // Anonymous gets 404 + noindex + no-store; camera=(self) only on /gate.
  for (const gatePath of ['/gate', '/ja/gate', '/vi/gate'] as const) {
    const res = await request.get(gatePath);
    expect(res.status(), `anon GET ${gatePath}`).toBe(404);
    expect(res.headers()['permissions-policy']).toBe('camera=(self), microphone=(), geolocation=()');
    expect(res.headers()['x-robots-tag'] ?? '').toContain('noindex');
    expect(res.headers()['cache-control'] ?? '').toMatch(/no-store/i);
  }
  for (const otherPath of ['/', '/admin', '/admin/orders'] as const) {
    const res = await request.get(otherPath);
    expect(res.headers()['permissions-policy'], `policy on ${otherPath}`).toBe(
      'camera=(), microphone=(), geolocation=()',
    );
  }

  // Customer gets 404 on /gate.
  const custCtx = await browser.newContext();
  const custPage = await custCtx.newPage();
  const cust = randomAccount('gcust');
  await signUpVerifyAndSignIn(custPage, smtp.apiUrl, cust);
  expect((await custPage.goto('/gate'))?.status()).toBe(404);
  await custCtx.close();

  // Gate staff gets 200 on /gate and 404 on all /admin routes.
  const gateCtx = await browser.newContext();
  const gatePage = await gateCtx.newPage();
  const gateUser = randomAccount('gstaff');
  await signUpVerifyAndSignIn(gatePage, smtp.apiUrl, gateUser);
  await withOpsDb((c) =>
    c.query(`UPDATE users SET role = 'gate' WHERE email = $1`, [gateUser.email]),
  );

  expect((await gatePage.goto('/gate'))?.status()).toBe(200);
  for (const adm of ['/admin', '/admin/orders', '/admin/recovery', '/admin/settings'] as const) {
    expect((await gatePage.goto(adm))?.status(), `gate GET ${adm}`).toBe(404);
  }
  await gateCtx.close();
});

async function assertInvalidScanMatrix(page: import('@playwright/test').Page, fx: Awaited<ReturnType<typeof seedOpsFixtureForEmail>>) {
  for (const [label, input, expectedText] of [
    ['wrong day', fx.wrongDayQr, 'Wrong race day'],
    ['stale QR', fx.staleQr, 'out of date'],
    ['tampered QR', `${fx.validQr.slice(0, -1)}${fx.validQr.endsWith('A') ? 'B' : 'A'}`, 'verified'],
    ['cancelled ticket', fx.cancelledTicketCode, 'cancelled'],
    ['emoji', '🐎🎫❌', 'format'],
  ] as const) {
    await page.locator('#gate-ticket-code').fill(input);
    await page.locator('main form button[type="submit"]').click();
    await expect(page.locator('[role="dialog"]'), label).toContainText(new RegExp(expectedText, 'i'));
    await page.keyboard.press('Escape');
  }
}

async function runNoJsGateScan(browser: import('@playwright/test').Browser, cookies: Awaited<ReturnType<import('@playwright/test').BrowserContext['cookies']>>, buyerEmail: string) {
  const fxNoJs = await seedOpsFixtureForEmail(buyerEmail, 'gnojs');
  const noJsCtx = await browser.newContext({ javaScriptEnabled: false });
  await noJsCtx.addCookies(cookies);
  const noJsPage = await noJsCtx.newPage();
  await noJsPage.goto(`/gate?day=${fxNoJs.raceDaySlug}&gate=Main+Gate`);
  await noJsPage.locator('#gate-ticket-code').fill(fxNoJs.validTicketCode);
  await noJsPage.locator('main form button[type="submit"]').click();
  await expect(noJsPage.locator('main')).toContainText('Admit guest');
  await expect(noJsPage.locator('main')).toContainText('1 / 1');
  await noJsCtx.close();
}

async function assertOfflineAndDuplicateRetry(
  ctx: import('@playwright/test').BrowserContext,
  page: import('@playwright/test').Page,
  fx: Awaited<ReturnType<typeof seedOpsFixtureForEmail>>,
  buyerEmail: string,
) {
  await ctx.setOffline(true);
  await page.locator('#gate-ticket-code').fill(fx.validQr);
  await page.locator('main form button[type="submit"]').click();
  await expect(page.locator('[role="dialog"]')).toContainText('Not recorded');
  await expect(page.locator('[role="dialog"]')).not.toContainText('Admit guest');

  await ctx.setOffline(false);
  await page.locator('[role="dialog"] button', { hasText: /Retry same scan/i }).click();
  await expect(page.locator('[role="dialog"]')).toContainText('Admit guest');
  await page.keyboard.press('Escape');
  await expect(page.locator('main')).toContainText('1 / 1');

  const fxRetry = await seedOpsFixtureForEmail(buyerEmail, 'gretry');
  await page.goto(`/gate?day=${fxRetry.raceDaySlug}&gate=Gate+A`);
  let dropFirst = true;
  await page.route('**/gate**', async (route) => {
    const req = route.request();
    if (dropFirst && req.method() === 'POST') {
      dropFirst = false;
      const resp = await route.fetch();
      expect(resp.status()).toBe(200);
      await route.abort('connectionreset');
      return;
    }
    await route.continue();
  });
  await page.locator('#gate-ticket-code').fill(fxRetry.validQr);
  await page.locator('main form button[type="submit"]').click();
  await expect(page.locator('[role="dialog"]')).toContainText('Not recorded');
  await page.locator('[role="dialog"] button', { hasText: /Retry same scan/i }).click();
  await expect(page.locator('[role="dialog"]')).toContainText('Admit guest');
  await page.keyboard.press('Escape');
  await page.unroute('**/gate**');
  await page.goto(`/gate?day=${fx.raceDaySlug}&gate=Gate+A`);
}

test('gate check-in handles valid QR, repeat, wrong day, tampered/stale/cancelled/emoji, offline retry, camera fallback, and No-JS', async ({
  browser,
}) => {
  const buyer = randomAccount('gbuy');
  const gateUser = randomAccount('gscan');
  const admin = randomAccount('gadm');
  const consoleErrors: string[] = [];

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => consoleErrors.push(err.message));

  await signUpVerifyAndSignIn(page, smtp.apiUrl, buyer);
  const fx = await seedOpsFixtureForEmail(buyer.email, 'gate1');
  await ctx.clearCookies();
  await signUpVerifyAndSignIn(page, smtp.apiUrl, admin);
  grantAdminCli(admin.email);
  await ctx.clearCookies();
  await signUpVerifyAndSignIn(page, smtp.apiUrl, gateUser);
  await withOpsDb((c) => c.query(`UPDATE users SET role = 'gate' WHERE email = $1`, [gateUser.email]));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/gate');
  await page.locator('#gate-shift-day').selectOption(fx.raceDaySlug);
  await page.locator('#gate-shift-name').fill('Gate A');
  await page.locator('main form button[type="submit"]').click();
  await expect(page).toHaveURL(new RegExp(`day=${fx.raceDaySlug}`));
  await expect(page.locator('main')).toContainText('0 / 1');

  await expect(page.locator('main button', { hasText: /Start camera/i })).toBeEnabled({ timeout: 15_000 });
  const soundBtn = page.locator('button[aria-pressed]').first();
  const prevPressed = await soundBtn.getAttribute('aria-pressed');
  await soundBtn.click();
  await expect(soundBtn).toHaveAttribute('aria-pressed', prevPressed === 'true' ? 'false' : 'true');
  await page.locator('main button', { hasText: /Start camera/i }).click();
  await expect(page.locator('#gate-camera-error, [data-testid="gate-camera-fallback"], main [role="alert"]').first()).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#gate-ticket-code')).toBeFocused({ timeout: 5_000 });

  await assertOfflineAndDuplicateRetry(ctx, page, fx, buyer.email);
  await page.locator('#gate-ticket-code').fill(fx.validQr);
  await page.keyboard.press('Enter');
  await expect(page.locator('[role="dialog"]')).toContainText('Already used');
  await expect(page.locator('[role="dialog"]')).toContainText('Gate A');
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('[role="dialog"] button')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('[role="dialog"] button')).toBeFocused();
  await page.keyboard.press('Escape');

  await assertInvalidScanMatrix(page, fx);
  await runNoJsGateScan(browser, await ctx.cookies(), buyer.email);
  await ctx.close();
  expect(
    consoleErrors.filter(
      (e) =>
        !e.includes('ERR_INTERNET_DISCONNECTED') &&
        !e.includes('ERR_CONNECTION_RESET') &&
        !e.includes('Failed to fetch'),
    ),
  ).toEqual([]);
});
