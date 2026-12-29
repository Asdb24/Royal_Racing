import { expect, test, type Page } from '@playwright/test';
import {
  createVerifiedUserViaAuth,
  findOpenRaceDay,
  holdSeatsForUser,
  openPayDb,
} from './checkout-support';

const CLOCK = /^\d{2}:\d{2}$/;

async function secondsLeft(page: Page): Promise<number> {
  const text = await page.locator('main').getByText(CLOCK).first().innerText();
  const [minutes, seconds] = text.split(':').map(Number);
  return minutes! * 60 + seconds!;
}

/** Opens checkout with a fresh ten-minute hold on a computer whose clock is off by `skewMs`. */
async function openCheckout(page: Page, skewMs: number, run: (path: string) => Promise<void>) {
  const { pool, db } = await openPayDb();
  try {
    await page.addInitScript((skew) => {
      const realNow = Date.now.bind(Date);
      Date.now = () => realNow() + skew;
    }, skewMs);
    const user = await createVerifiedUserViaAuth(page, pool, { prefix: 'clock' });
    const day = await findOpenRaceDay(pool, 'USD', 21);
    const { orderCode } = await holdSeatsForUser(db, user.id, day.raceDayId, day.seatIds.slice(0, 1));
    await page.goto(`/checkout/${orderCode}`);
    await run(`/checkout/${orderCode}`);
  } finally {
    await pool.end();
  }
}

for (const [name, minutes] of [['fast', 30], ['slow', -30]] as const) {
  test(`a computer clock 30 minutes ${name} does not change the hold countdown`, async ({ page }) => {
    await openCheckout(page, minutes * 60_000, async () => {
      await page.waitForTimeout(1_500);
      const shown = await secondsLeft(page);
      expect(shown).toBeGreaterThan(570);
      expect(shown).toBeLessThanOrEqual(600);

      await page.getByRole('button', { name: 'Add 10 more minutes' }).click();
      await expect.poll(() => secondsLeft(page)).toBeGreaterThan(1_150);
      expect(await secondsLeft(page)).toBeLessThanOrEqual(1_200);
      await expect(page.getByText('1 extension left')).toBeVisible();
    });
  });
}

test('leaving checkout and coming Back does not restart the countdown', async ({ page }) => {
  await openCheckout(page, 0, async (path) => {
    await expect(page.getByRole('button', { name: 'Add 10 more minutes' })).toBeVisible();
    const before = await secondsLeft(page);
    await page.getByRole('contentinfo').getByRole('link', { name: 'Help' }).click();
    await page.waitForURL('**/help');
    await page.waitForTimeout(4_000);
    await page.goBack();
    await page.waitForURL(`**${path}`);
    await page.waitForTimeout(1_200);
    expect(await secondsLeft(page)).toBeLessThanOrEqual(before - 4);
  });
});

test('checkout takes the Pay button away the moment the hold ends', async ({ page }) => {
  const { pool, db } = await openPayDb();
  try {
    const user = await createVerifiedUserViaAuth(page, pool, { prefix: 'ended' });
    const day = await findOpenRaceDay(pool, 'USD', 21);
    const { orderCode } = await holdSeatsForUser(db, user.id, day.raceDayId, day.seatIds.slice(0, 1));
    await pool.query(
      "UPDATE orders SET expires_at = clock_timestamp() + interval '6 seconds' WHERE code = $1",
      [orderCode],
    );
    await page.goto(`/checkout/${orderCode}`);
    await expect(page.getByTestId('checkout-pay-button')).toBeVisible();
    await expect(page.getByRole('alert').getByText('nothing was charged')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('checkout-pay-button')).toHaveCount(0);
    await expect(page.getByText('Maximum extensions used')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Choose seats again' })).toBeVisible();
  } finally {
    await pool.end();
  }
});
