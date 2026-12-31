import { expect, test, type Page } from '@playwright/test';
import {
  createVerifiedUserViaAuth,
  ensureRaceDayAddOn,
  findOpenRaceDay,
  holdSeatsForUser,
  openPayDb,
} from './checkout-support';
import { createVerifiedSession, randomCreds, resetDayOrders } from './seats-fixture';

const DAY_SLUG = 'del-mar-2027-09-05';

test.beforeEach(() => resetDayOrders(DAY_SLUG));
test.afterEach(() => resetDayOrders(DAY_SLUG));

/** Opens a page whose scripts wait for the returned function, like a slow connection. */
async function openWithSlowScripts(page: Page, path: string): Promise<() => Promise<void>> {
  let release = () => {};
  const released = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/_next/static/**/*.js*', async (route) => {
    await released;
    await route.continue();
  });
  await page.goto(path, { waitUntil: 'commit' });
  return async () => {
    release();
    await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
  };
}

test('the number of guests picked before the scripts arrive is the number held', async ({ context, page }) => {
  await createVerifiedSession(context, randomCreds('early'));
  const finishLoading = await openWithSlowScripts(page, `/race-days/${DAY_SLUG}?stand=standing`);
  const picker = page.getByTestId('standing-picker');
  await picker.getByLabel('Number of guests').selectOption('3');
  await finishLoading();

  await expect(picker.getByLabel('Number of guests')).toHaveValue('3');
  await expect(picker.getByText('$75', { exact: false })).toBeVisible();
  await picker.getByRole('button', { name: 'Hold standing places' }).click();
  await expect(picker.getByRole('status')).toContainText('Held 3 seats');
});

test('several stand filters set before the scripts arrive all apply', async ({ page }) => {
  const finishLoading = await openWithSlowScripts(page, `/race-days/${DAY_SLUG}`);
  const finder = page.getByRole('region', { name: 'Find the right stand' });
  await finder.getByLabel('Max price').selectOption('12000');
  await finder.getByLabel('Covered only').check();
  await finishLoading();

  await expect(finder.getByRole('button', { name: 'Clear filters' })).toBeVisible();
  await expect(finder.getByLabel('Max price')).toHaveValue('12000');
  await expect(finder.getByLabel('Covered only')).toBeChecked();
  await expect(finder.getByLabel('Finish-line view')).not.toBeChecked();
  await expect(finder.getByRole('status')).not.toContainText('4 stands');
});

test('an email typed before the scripts arrive survives a failed sign-in', async ({ page }) => {
  const finishLoading = await openWithSlowScripts(page, '/sign-in');
  const email = page.locator('#signin-email');
  const { email: typed } = randomCreds('typed');
  await email.fill(typed);
  await page.locator('#signin-password').fill('not-the-password');
  await finishLoading();

  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(page.locator('#signin-password')).toHaveValue('not-the-password');
  await page.locator('form').filter({ has: email }).locator('button[type="submit"]').click();
  await expect(page.locator('[role="alert"]:not(:empty)').first()).toBeVisible();
  await expect(email).toHaveValue(typed);
});

test('extras and billing filled in before the scripts arrive are in the total', async ({ page }) => {
  const { pool, db } = await openPayDb();
  try {
    const user = await createVerifiedUserViaAuth(page, pool);
    const day = await findOpenRaceDay(pool, 'USD');
    const { raceDayAddOnId } = await ensureRaceDayAddOn(pool, day.raceDayId, 'USD');
    const held = await holdSeatsForUser(db, user.id, day.raceDayId, [day.seatIds[0]!]);

    const finishLoading = await openWithSlowScripts(page, `/checkout/${held.orderCode}`);
    const quantity = page.locator(`select[name="addon_${raceDayAddOnId}"]`);
    const payButton = page.getByTestId('checkout-pay-button');
    const before = await payButton.innerText();
    await quantity.selectOption('2');
    await page.locator('summary', { hasText: 'Add company name, address, or tax ID to your invoice' }).click();
    await page.locator('#billing-company').fill('Acme Turf Club');
    await page.locator('#billing-address').fill('1 Derby Way, Del Mar, CA');
    await page.locator('#billing-tax-id').fill('TAX-98765');
    await finishLoading();

    await expect(quantity).toHaveValue('2');
    await expect(page.locator('#billing-company')).toHaveValue('Acme Turf Club');
    await expect(page.locator('#billing-address')).toHaveValue('1 Derby Way, Del Mar, CA');
    await expect(page.locator('#billing-tax-id')).toHaveValue('TAX-98765');
    await expect(payButton).not.toHaveText(before);
  } finally {
    await pool.end();
  }
});

test('seats clicked in quick succession after hydration are all selected', async ({ page }) => {
  await page.goto(`/race-days/${DAY_SLUG}?stand=main`);
  await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
  const keys = ['E9', 'E10', 'E11', 'E12', 'E13', 'E14'];
  await expect(page.locator(`[data-seat-key="${keys[0]}"]`)).toBeVisible();
  // Rapid synthetic clicks after hydration verify the seat map retains every toggle in a burst.
  await page.evaluate(async (seatKeys) => {
    for (const key of seatKeys) {
      document.querySelector(`[data-seat-key="${key}"]`)!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
  }, keys);
  for (const key of keys) {
    await expect(page.locator(`[data-seat-key="${key}"]`)).toHaveAttribute('aria-pressed', 'true');
  }
});
