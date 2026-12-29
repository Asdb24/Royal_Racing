import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  grantAdminCli,
  randomAccount,
  retireSeededDays,
  seedOpsFixtureForEmail,
  signUpVerifyAndSignIn,
  type SeededOpsFixture,
} from './ops-fixtures';

test.describe.configure({ timeout: 180_000 });

test.afterEach(retireSeededDays);

async function assertEmailWrapsCleanly(page: Page, orderCode: string, email: string, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/admin/orders?q=${orderCode}`);
  const hasMidWordBreak = await page.evaluate((targetEmail) => {
    const paragraphs = [...document.querySelectorAll('main ul p')];
    const target = paragraphs.find((p) => (p.textContent ?? '').includes(targetEmail));
    if (!target) return ['missing email'];
    if (getComputedStyle(target).wordBreak === 'break-all') return ['word-break: break-all'];
    const broken: string[] = [];
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      if (!(node.textContent ?? '').trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      if (range.getClientRects().length > 1) broken.push(node.textContent ?? '');
    }
    return broken;
  }, email);
  expect(hasMidWordBreak, `email at ${width}px`).toEqual([]);
}

async function assertFriendlyRaceDayFilter(
  browser: Browser,
  ctx: BrowserContext,
  page: Page,
  fx: SeededOpsFixture,
) {
  await page.goto(`/admin/orders?raceDay=${encodeURIComponent(fx.venueNameEn)}`);
  await expect(page.locator('main')).toContainText(fx.orderCode);
  await page.goto(`/admin/orders?raceDay=${fx.onDate}`);
  await expect(page.locator('main')).toContainText(fx.orderCode);
  await page.goto(`/admin/orders?raceDay=${encodeURIComponent(`${fx.venueNameEn} ${fx.onDate}`)}`);
  await expect(page.locator('main')).toContainText(fx.orderCode);

  const cookies = await ctx.cookies();
  const noJsCtx = await browser.newContext({ javaScriptEnabled: false });
  await noJsCtx.addCookies(cookies);
  const noJsPage = await noJsCtx.newPage();
  await noJsPage.goto('/admin/orders');
  await noJsPage.locator('input[name="raceDay"]').fill(`${fx.venueNameEn} ${fx.onDate}`);
  await noJsPage.locator('form[role="search"] button[type="submit"]').click();
  await expect(noJsPage.locator('main')).toContainText(fx.orderCode);
  await noJsCtx.close();
}

test('acceptance checks: recovery anchor, orders link, friendly filter, borders, email wrap, and no em dashes', async ({
  browser,
}) => {
  const admin = randomAccount('accadm');
  const buyer = randomAccount('accbuy');
  const ctx = await browser.newContext();
  const page = await ctx.newPage();

  await signUpVerifyAndSignIn(page, buyer);
  const fx = await seedOpsFixtureForEmail(buyer.email, 'acc1');
  await ctx.clearCookies();
  await signUpVerifyAndSignIn(page, admin);
  grantAdminCli(admin.email);

  for (const path of [`/admin/race-days/${fx.raceDaySlug}/cancel`, `/admin/orders/${fx.orderCode}`, '/gate'] as const) {
    await page.goto(path);
    expect(await page.title(), `no em dash in title for ${path}`).not.toContain('—');
  }

  await page.goto(`/admin/orders/${fx.orderCode}`);
  await page.locator(`main a[href="/admin/recovery?refundId=${fx.failedRefundId}#refund-${fx.failedRefundId}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/admin/recovery\\?refundId=${fx.failedRefundId}#refund-${fx.failedRefundId}$`));
  await expect(page.locator(`#refund-${fx.failedRefundId}`)).toBeFocused({ timeout: 10_000 });
  await page.locator(`#refund-${fx.failedRefundId} a[href="/admin/orders/${fx.orderCode}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/admin/orders/${fx.orderCode}$`));

  const doubleBorderCount = await page.evaluate(() =>
    [...document.querySelectorAll('main section > ul, main section > ol')].filter(
      (el) => getComputedStyle(el).borderTopWidth !== '0px',
    ).length,
  );
  expect(doubleBorderCount).toBe(0);

  await page.goto(`/admin/race-days/${fx.raceDaySlug}`);
  const viewOrdersLink = page.locator(`main a[href="/admin/orders?raceDay=${fx.raceDaySlug}"]`);
  await expect(viewOrdersLink).toContainText('(1)');
  await viewOrdersLink.click();
  await expect(page.locator('main')).toContainText(fx.orderCode);

  for (const width of [390, 1440]) await assertEmailWrapsCleanly(page, fx.orderCode, buyer.email, width);
  await assertFriendlyRaceDayFilter(browser, ctx, page, fx);
  await ctx.close();
});

test('all admin and gate pages fit at 320px width with largest text size', async ({ page }) => {
  const admin = randomAccount('lrgadm');
  const buyer = randomAccount('lrgbuy');
  await signUpVerifyAndSignIn(page, buyer);
  const fx = await seedOpsFixtureForEmail(buyer.email, 'lrg1');
  await page.context().clearCookies();
  await signUpVerifyAndSignIn(page, admin);
  grantAdminCli(admin.email);

  const routes = [
    '/admin',
    '/admin/race-days',
    `/admin/race-days/${fx.raceDaySlug}`,
    `/admin/race-days/${fx.raceDaySlug}/cancel`,
    '/admin/orders',
    `/admin/orders/${fx.orderCode}`,
    '/admin/recovery',
    '/admin/settings',
    '/admin/users',
    '/admin/audit',
    '/gate',
    `/gate?day=${fx.raceDaySlug}&gate=Main+Gate`,
  ];

  await page.setViewportSize({ width: 320, height: 800 });
  const overflows: string[] = [];
  for (const route of routes) {
    await page.goto(route);
    await page.evaluate(() => {
      document.documentElement.dataset.size = 'largest';
    });
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    if (metrics.scrollWidth > metrics.innerWidth) {
      overflows.push(`${route}: ${metrics.scrollWidth} > ${metrics.innerWidth}`);
    }
  }
  expect(overflows).toEqual([]);
});
