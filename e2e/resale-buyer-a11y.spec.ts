import { expect, test, type Page } from '@playwright/test';
import { createVerifiedUserViaAuth, openPayDb } from './checkout-support';
import {
  expectAxeClean,
  expectNoSidewaysScroll,
  expectReadableAndTappable,
} from './support/admin-page-checks';
import {
  RESALE_BUYER_A11Y_DAYS,
  createDbSeller,
  loadResaleDay,
  resetResaleBuyerDays,
  seedResaleListing,
} from './support/resale-buyer-fixture';

const WIDTHS = [390, 1440] as const;

const HOLD_BUTTON = {
  en: 'Hold ticket and go to checkout',
  ja: '仮予約してお支払いへ進む',
  vi: 'Giữ vé và đi tới thanh toán',
} as const;

async function checkRoute(page: Page, route: string, within = 'main'): Promise<void> {
  for (const width of WIDTHS) {
    const label = `${route} @${width}`;
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(route);
    await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expectAxeClean(page, label);
    await expectNoSidewaysScroll(page, label);
    await expectReadableAndTappable(page, label, within);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  }
}

for (const locale of ['en', 'ja', 'vi'] as const) {
  test(`resale buyer pages are accessible at AAA in ${locale}`, async ({ page }) => {
    test.setTimeout(240_000);
    const payDb = await openPayDb();
    try {
      await resetResaleBuyerDays(payDb.pool, [RESALE_BUYER_A11Y_DAYS[locale]]);
      const day = await loadResaleDay(payDb.pool, RESALE_BUYER_A11Y_DAYS[locale], 'main');
      const seller = await createDbSeller(payDb.pool);
      const seeded = await seedResaleListing(payDb, {
        day,
        sellerId: seller,
        seatIndex: 0,
        askPriceMinor: Math.max(100, day.priceMinor - 500),
      });
      await createVerifiedUserViaAuth(page, payDb.pool, { prefix: `rs-a11y-${locale}`, locale });

      const prefix = locale === 'en' ? '' : `/${locale}`;
      await checkRoute(page, `${prefix}/resale`);
      await checkRoute(page, `${prefix}/resale?raceDay=${day.slug}&sort=recent`);
      await checkRoute(page, `${prefix}/resale/${seeded.listingId}`);
      await checkRoute(page, `${prefix}/resale/99999999`);
      await checkRoute(
        page,
        `${prefix}/race-days/${day.slug}`,
        'section[aria-labelledby="race-day-resale-heading"]',
      );

      // Hold and audit resale checkout & order pages
      await page.goto(`${prefix}/resale/${seeded.listingId}`);
      await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
      await page.getByRole('button', { name: HOLD_BUTTON[locale] }).click();
      await expect(page).toHaveURL(/\/checkout\/RR[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}/, { timeout: 20_000 });
      const checkoutPath = new URL(page.url()).pathname;
      await checkRoute(page, checkoutPath);

      await page.getByTestId('checkout-pay-button').click();
      await expect(page).toHaveURL(/\/pay\/simulator\//, { timeout: 20_000 });
      await page.locator('button[name="outcome"][value="succeeded"]').click();
      await expect(page.locator('#order-tickets-heading')).toBeVisible({ timeout: 20_000 });
      const orderPath = new URL(page.url()).pathname;
      await checkRoute(page, orderPath);
    } finally {
      await payDb.pool.end();
    }
  });
}

test('resale pages reflow at 320px with largest text', async ({ page }) => {
  test.setTimeout(60_000);
  const payDb = await openPayDb();
  try {
    await resetResaleBuyerDays(payDb.pool, [RESALE_BUYER_A11Y_DAYS.reflow]);
    const day = await loadResaleDay(payDb.pool, RESALE_BUYER_A11Y_DAYS.reflow, 'main');
    const seller = await createDbSeller(payDb.pool);
    const seeded = await seedResaleListing(payDb, { day, sellerId: seller, seatIndex: 0 });
    await page.setViewportSize({ width: 320, height: 800 });
    for (const route of ['/resale', `/resale/${seeded.listingId}`, '/resale/99999999']) {
      await page.goto(route);
      await page.evaluate(() => {
        document.documentElement.dataset.size = 'largest';
      });
      await expectNoSidewaysScroll(page, `${route} @320 largest`);
    }
  } finally {
    await payDb.pool.end();
  }
});
