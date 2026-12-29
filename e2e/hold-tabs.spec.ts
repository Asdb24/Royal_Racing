import { expect, test, type Page } from '@playwright/test';
import {
  clickHoldAndWaitBar,
  createVerifiedSession,
  randomCreds,
  resetDayOrders,
  selectSeatOnMap,
  selectStand,
  waitHydrated,
  withDb,
} from './seats-fixture';

const DAY_SLUG = 'keeneland-2027-10-23';

test.beforeEach(() => resetDayOrders(DAY_SLUG));
test.afterEach(() => resetDayOrders(DAY_SLUG));

const bar = (page: Page) => page.getByTestId('hold-bar');

async function waitScriptsReady(page: Page): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
}

async function holdTwoSeats(page: Page): Promise<string> {
  await page.goto(`/race-days/${DAY_SLUG}?stand=main`);
  await waitHydrated(page);
  await selectSeatOnMap(page, 'E9');
  await selectSeatOnMap(page, 'E10');
  return clickHoldAndWaitBar(page);
}

async function barSeconds(page: Page): Promise<number> {
  const [minutes, seconds] = (await page.getByTestId('countdown-time').innerText()).split(':').map(Number);
  return minutes! * 60 + seconds!;
}

test('coming Back from checkout counts the time spent there, even offline', async ({ context, page }) => {
  await createVerifiedSession(context, randomCreds('rail'));
  await holdTwoSeats(page);
  const before = await barSeconds(page);

  await bar(page).getByRole('link', { name: 'Go to checkout' }).click();
  await page.waitForURL('**/checkout/**');
  // Without the server the bar has only its own clock to go by.
  await page.route('**/*', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()));
  await page.waitForTimeout(6_000);
  await page.goBack();
  await expect(bar(page)).toBeVisible();
  expect(await barSeconds(page)).toBeLessThanOrEqual(before - 6);
});

test('checkout leaves an order that another tab released', async ({ context, page }) => {
  await createVerifiedSession(context, randomCreds('released'));
  const code = await holdTwoSeats(page);
  const checkout = await context.newPage();
  await checkout.goto(`/checkout/${code}`);
  await expect(checkout.getByTestId('checkout-pay-button')).toBeVisible();
  await waitScriptsReady(checkout);

  await bar(page).getByRole('button', { name: 'Release hold' }).click();
  await expect(bar(page)).toHaveCount(0);
  await checkout.waitForURL(`**/orders/${code}`);
  await expect(checkout.getByTestId('checkout-pay-button')).toHaveCount(0);
});

test('checkout shows the longer time when another tab extends the hold', async ({ context, page }) => {
  await createVerifiedSession(context, randomCreds('longer'));
  const code = await holdTwoSeats(page);
  const checkout = await context.newPage();
  await checkout.goto(`/checkout/${code}`);
  await waitScriptsReady(checkout);
  await expect(checkout.getByText('2 extensions left')).toBeVisible();

  await bar(page).getByRole('button', { name: 'Add 10 minutes' }).click();
  await expect(checkout.getByText('1 extension left')).toBeVisible();
});

test('a page opened from checkout still shows the hold', async ({ context, page }) => {
  await createVerifiedSession(context, randomCreds('leave'));
  const code = await holdTwoSeats(page);
  await page.goto(`/checkout/${code}`);
  await waitScriptsReady(page);
  await page.getByRole('contentinfo').getByRole('link', { name: 'Help' }).click();
  await page.waitForURL('**/help');
  await expect(bar(page)).toHaveAttribute('data-order-code', code);
});

test('an order paid elsewhere leaves the bar without saying the hold expired', async ({ context, page }) => {
  await createVerifiedSession(context, randomCreds('paid'));
  const code = await holdTwoSeats(page);
  await withDb(async (client) => {
    await client.query("UPDATE seat_claims SET state = 'sold', expires_at = NULL WHERE order_id = (SELECT id FROM orders WHERE code = $1)", [code]);
    await client.query("UPDATE orders SET status = 'paid' WHERE code = $1", [code]);
  });
  await expect(bar(page)).toHaveCount(0, { timeout: 12_000 });
});

test('the last standing places stay payable for the person holding them', async ({ context, page }) => {
  await createVerifiedSession(context, randomCreds('last'));
  await page.goto(`/race-days/${DAY_SLUG}`);
  await waitHydrated(page);
  await selectStand(page, 'standing');
  const picker = page.getByTestId('standing-picker');
  await page.route('**/api/race-days/**/availability**', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { stands: { standCode: string; free: number }[] };
    for (const stand of body.stands) if (stand.standCode === 'standing') stand.free = 0;
    await route.fulfill({ response, json: body });
  });
  await picker.getByLabel('Number of guests').selectOption('2');
  await picker.getByRole('button', { name: 'Hold standing places' }).click();
  await expect(bar(page)).toBeVisible({ timeout: 15_000 });
  await expect(picker.getByRole('status')).toContainText('Held 2 seats');
  await page.waitForTimeout(1_000);
  await expect(picker.getByTestId('booking-checkout-link')).toBeVisible();
  await expect(picker.getByText('sold out', { exact: false })).toHaveCount(0);
});

test('Choose for me names the stand in the visitor\'s language', async ({ context, page }) => {
  await createVerifiedSession(context, randomCreds('named'), 'vi');
  await page.goto(`/vi/race-days/${DAY_SLUG}`);
  await waitHydrated(page);
  const form = page.getByTestId('best-seats-picker');
  await form.getByRole('button').last().click();
  const said = form.getByRole('status');
  await expect(said).toContainText(/[A-I]\d+/);
  await expect(said).not.toContainText(/\b(main|finish|bend|standing)\b/);
});
