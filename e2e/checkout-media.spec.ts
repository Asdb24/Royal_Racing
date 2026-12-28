import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  REPORTS_DIR,
  createVerifiedUserViaAuth,
  ensureReportsDir,
  findOpenRaceDay,
  holdSeatsForUser,
  openPayDb,
} from './checkout-support';

test.beforeAll(() => {
  ensureReportsDir();
});

async function recordCheckoutJourney(
  browser: import('@playwright/test').Browser,
  width: number,
  height: number,
  outputFile: string,
  locale: 'vi' | 'en',
): Promise<void> {
  const { pool, db } = await openPayDb();
  const context = await browser.newContext({
    viewport: { width, height },
    recordVideo: { dir: REPORTS_DIR, size: { width, height } },
  });
  const page = await context.newPage();
  const video = page.video();
  const prefix = locale === 'en' ? '' : `/${locale}`;
  try {
    const user = await createVerifiedUserViaAuth(page, pool, {
      locale,
      prefix: `vid-${width}`,
    });
    const raceDay = await findOpenRaceDay(pool, 'USD', 20);
    const held = await holdSeatsForUser(
      db,
      user.id,
      raceDay.raceDayId,
      [raceDay.seatIds[0]!],
      locale,
    );

    await page.goto(`${prefix}/checkout/${held.orderCode}`);
    await page.waitForTimeout(450);
    await page.getByTestId('checkout-pay-button').click();
    await expect(page).toHaveURL(new RegExp(`${prefix}/pay/simulator/`), { timeout: 20_000 });
    await page.waitForTimeout(500);
    await page.locator('button[name="outcome"][value="succeeded"]').click();
    await expect(page).toHaveURL(new RegExp(`${prefix}/orders/${held.orderCode}\\?returning=1`), { timeout: 20_000 });
    await expect(page.locator('#order-tickets-heading')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(950);

    await page.goto(`${prefix}/tickets`);
    await page.waitForTimeout(400);
    const cancelBtn = page.getByRole('button', {
      name: locale === 'vi' ? 'Huỷ vé' : 'Cancel ticket',
    });
    await cancelBtn.first().click();
    const dialog = page.locator('dialog').first();
    await expect(dialog).toBeVisible();
    await page.waitForTimeout(450);
    await dialog.locator('form button[type="submit"]').click();
    await expect(page.locator('[data-ticket-status="cancelled"]').first()).toBeVisible();
    await page.waitForTimeout(600);
  } finally {
    await context.close();
    await pool.end();
  }

  if (video) {
    const recordedPath = await video.path();
    const targetPath = path.join(REPORTS_DIR, outputFile);
    if (fs.existsSync(targetPath)) fs.rmSync(targetPath, { force: true });
    fs.renameSync(recordedPath, targetPath);
  }
}

test('records 1440px and 390px end-to-end checkout, reveal, and cancel videos', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  await recordCheckoutJourney(browser, 1440, 900, 'flow-1440.webm', 'vi');
  await recordCheckoutJourney(browser, 390, 844, 'flow-390.webm', 'vi');
});
