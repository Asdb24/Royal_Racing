import { expect, test } from '@playwright/test';
import {
  createVerifiedUserViaAuth,
  ensureRaceDayAddOn,
  findOpenRaceDay,
  holdSeatsForUser,
  openPayDb,
} from './checkout-support';

/** React resets a form after each submit, and a controlled select used to fall back to its first value. */
test('a refused checkout keeps the chosen add-on, and the next try buys exactly that', async ({ page }) => {
  const { pool, db } = await openPayDb();
  try {
    const user = await createVerifiedUserViaAuth(page, pool, { locale: 'en', prefix: 'choices' });
    const day = await findOpenRaceDay(pool, 'USD');
    const addOn = await ensureRaceDayAddOn(pool, day.raceDayId, 'USD', 10);
    const held = await holdSeatsForUser(db, user.id, day.raceDayId, [day.seatIds[0]!], 'en');

    await page.goto(`/checkout/${held.orderCode}`);
    const quantity = page.locator(`#addon-${addOn.raceDayAddOnId}`);
    await quantity.selectOption('2');
    await page.evaluate(() => {
      const unknown = Object.assign(document.createElement('input'), {
        type: 'hidden', id: 'unknown-add-on', name: 'addon_2147483000', value: '-1',
      });
      document.querySelector('main form')!.append(unknown);
    });
    await page.getByTestId('checkout-pay-button').click();
    await expect(page.locator('main [role="alert"]:not(:empty)')).toBeVisible();
    await expect(quantity).toHaveValue('2');

    await page.evaluate(() => document.getElementById('unknown-add-on')!.remove());
    await page.getByTestId('checkout-pay-button').click();
    await expect(page).toHaveURL(/\/pay\/simulator\//, { timeout: 20_000 });
    const bought = await pool.query<{ quantity: number }>(
      'SELECT quantity FROM order_add_ons WHERE order_id = $1',
      [held.orderId],
    );
    expect(bought.rows.map((row) => Number(row.quantity))).toEqual([2]);
  } finally {
    await pool.end();
  }
});
