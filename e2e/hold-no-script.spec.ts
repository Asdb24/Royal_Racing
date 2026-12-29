import { expect, test, type Browser, type BrowserContext } from '@playwright/test';
import {
  clickHoldAndWaitBar,
  createVerifiedSession,
  randomCreds,
  resetDayOrders,
  selectSeatOnMap,
  waitHydrated,
  withDb,
} from './seats-fixture';

// Files run side by side and each clears its own race day, so no two may share one.
const DAY_SLUG = 'saratoga-2027-08-28';

test.beforeEach(() => resetDayOrders(DAY_SLUG));
test.afterEach(() => resetDayOrders(DAY_SLUG));

async function orderRow(code: string): Promise<{ status: string; extensions: number }> {
  return withDb(async (client) => {
    const res = await client.query<{ status: string; extensions: number }>('SELECT status, extensions FROM orders WHERE code = $1', [code]);
    return res.rows[0]!;
  });
}

async function openWithoutScripts(browser: Browser, signedIn: BrowserContext) {
  const context = await browser.newContext({ javaScriptEnabled: false, storageState: await signedIn.storageState() });
  const page = await context.newPage();
  await page.goto(`/ja/race-days/${DAY_SLUG}`);
  return { context, page };
}

test('a hold can be extended and released with scripts turned off', async ({ browser, context, page }) => {
  await createVerifiedSession(context, randomCreds('noscript'));
  await page.goto(`/race-days/${DAY_SLUG}?stand=main`);
  await waitHydrated(page);
  await selectSeatOnMap(page, 'E9');
  const code = await clickHoldAndWaitBar(page);
  expect(await orderRow(code)).toEqual({ status: 'pending', extensions: 0 });

  const plain = await openWithoutScripts(browser, context);
  const bar = plain.page.getByTestId('hold-bar');
  await bar.getByRole('button', { name: '10分延長する' }).click();
  await expect.poll(() => orderRow(code)).toEqual({ status: 'pending', extensions: 1 });
  await expect(plain.page).toHaveURL(new RegExp(`/ja/race-days/${DAY_SLUG}$`));

  await bar.locator('form').last().getByRole('button').click();
  await expect.poll(async () => (await orderRow(code)).status).not.toBe('pending');
  await expect(bar).toHaveCount(0);
  await plain.context.close();
});
