import { expect, test, type Page } from '@playwright/test';
import {
  clickHoldAndWaitBar,
  createVerifiedSession,
  randomCreds,
  resetDayOrders,
  selectSeatOnMap,
  selectStand,
  waitHydrated,
} from './seats-fixture';

const DAY_SLUG = 'nakayama-2027-12-19';

test.beforeEach(() => resetDayOrders(DAY_SLUG));
test.afterEach(() => resetDayOrders(DAY_SLUG));

async function pickTwoSeats(page: Page): Promise<void> {
  await selectStand(page, 'main');
  await selectSeatOnMap(page, 'E9');
  await selectSeatOnMap(page, 'E10');
}

/** Records the lowest scroll position reached until `stop` is read. */
async function watchScroll(page: Page): Promise<() => Promise<{ start: number; lowest: number }>> {
  await page.evaluate(() => {
    const seen = { start: window.scrollY, lowest: window.scrollY };
    (window as unknown as { __scrollSeen: typeof seen }).__scrollSeen = seen;
    const tick = () => {
      seen.lowest = Math.min(seen.lowest, window.scrollY);
      requestAnimationFrame(tick);
    };
    tick();
  });
  return () =>
    page.evaluate(() => (window as unknown as { __scrollSeen: { start: number; lowest: number } }).__scrollSeen);
}

test('holding and releasing seats keep the visitor at the seat map', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await createVerifiedSession(context, randomCreds('place'));
  await page.goto(`/race-days/${DAY_SLUG}`);
  await waitHydrated(page);
  await pickTwoSeats(page);

  const afterHold = await watchScroll(page);
  await clickHoldAndWaitBar(page);
  await page.waitForTimeout(1_200);
  const hold = await afterHold();
  expect(hold.start).toBeGreaterThan(600);
  expect(hold.lowest).toBeGreaterThan(hold.start - 60);
  await expect(page.locator('[data-seat-key="E9"]')).toBeInViewport();

  const afterRelease = await watchScroll(page);
  await page.getByTestId('hold-bar').getByRole('button', { name: 'Release hold' }).click();
  await expect(page.getByTestId('hold-bar')).toHaveCount(0);
  await page.waitForTimeout(1_200);
  const release = await afterRelease();
  expect(release.lowest).toBeGreaterThan(release.start - 160);
  await context.close();
});

test('Back to a page opened before the hold still shows the hold, and drops it once released', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await createVerifiedSession(context, randomCreds('back'));
  await page.goto('/season?q=December%20Stakes');
  await page.locator(`a[href="/race-days/${DAY_SLUG}"]`).first().click();
  await page.waitForURL(`**/race-days/${DAY_SLUG}*`);
  await waitHydrated(page);
  await page.locator('.rr-lang-trigger').click();
  await page.locator('.rr-lang-popover a', { hasText: '日本語' }).click();
  await page.waitForURL(`**/ja/race-days/${DAY_SLUG}*`);
  await waitHydrated(page);
  await pickTwoSeats(page);
  const code = await clickHoldAndWaitBar(page);

  await page.goBack();
  await expect(page).not.toHaveURL(/\/ja\//);
  await expect(page.getByTestId('hold-bar')).toHaveAttribute('data-order-code', code, { timeout: 3_000 });

  await page.getByTestId('hold-bar').getByRole('button', { name: 'Release hold' }).click();
  await expect(page.getByTestId('hold-bar')).toHaveCount(0);
  await page.goForward();
  await page.waitForURL(`**/ja/race-days/${DAY_SLUG}*`);
  await page.waitForTimeout(800);
  await expect(page.getByTestId('hold-bar')).toHaveCount(0);
  await context.close();
});
