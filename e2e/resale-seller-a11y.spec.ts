import { expect, test, type Page } from '@playwright/test';
import { createVerifiedUserViaAuth, openPayDb } from './checkout-support';
import {
  expectAxeClean,
  expectNoSidewaysScroll,
  expectReadableAndTappable,
} from './support/admin-page-checks';
import {
  buyPaidOrder,
  resetSellerDay,
  seedAdminSession,
  seedSellerListing,
  SELLER_DAYS,
} from './support/resale-seller-fixture';

const WIDTHS = [390, 1440] as const;

async function checkRoute(page: Page, route: string, within = 'main'): Promise<void> {
  for (const width of WIDTHS) {
    const label = `${route} @${width}`;
    await page.setViewportSize({ width, height: 900 });
    await page.goto(route);
    await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expectAxeClean(page, label);
    await expectNoSidewaysScroll(page, label);
    await expectReadableAndTappable(page, label, within);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  }
}

test('seller and admin resale pages pass axe AAA and responsive checks across en/ja/vi', async ({ browser }) => {
  test.setTimeout(240_000);
  const { pool, db } = await openPayDb();
  const sellerCtx = await browser.newContext();
  const adminCtx = await browser.newContext();
  const sellerPage = await sellerCtx.newPage();
  const adminPage = await adminCtx.newPage();
  try {
    const day = await resetSellerDay(pool, SELLER_DAYS.a11y);
    const seller = await createVerifiedUserViaAuth(sellerPage, pool, { prefix: 'rs-a11y' });
    await seedAdminSession(adminPage, pool, 'rs-a11y-adm');
    const order = await buyPaidOrder(pool, db, seller.id, day, [day.seatIds[0]!, day.seatIds[1]!]);
    const [sellCode, listedCode] = order.ticketCodes as [string, string];
    const listingId = await seedSellerListing(db, seller.id, listedCode, day.priceMinor);

    for (const locale of ['en', 'ja', 'vi'] as const) {
      const prefix = locale === 'en' ? '' : `/${locale}`;
      await checkRoute(sellerPage, `${prefix}/tickets`);
      await checkRoute(sellerPage, `${prefix}/tickets/${sellCode}/sell`);
      await checkRoute(sellerPage, `${prefix}/account`, 'section[aria-labelledby="account-resale-heading"]');
      await checkRoute(adminPage, `${prefix}/admin/resale`);
      await checkRoute(adminPage, `${prefix}/admin/resale/${listingId}/cancel`);
      await checkRoute(adminPage, `${prefix}/admin/orders/${order.orderCode}`);
    }

    await sellerPage.setViewportSize({ width: 320, height: 800 });
    await sellerPage.goto(`/tickets/${sellCode}/sell`);
    await sellerPage.evaluate(() => {
      document.documentElement.dataset.size = 'largest';
    });
    await expectNoSidewaysScroll(sellerPage, `/tickets/${sellCode}/sell @320 largest`);

    await sellerPage.setViewportSize({ width: 1440, height: 900 });
    await sellerPage.evaluate(() => {
      delete document.documentElement.dataset.size;
    });
    await sellerPage.goto(`/tickets/${sellCode}/sell`);
    const priceInput = sellerPage.getByLabel(/Sale price/);
    await priceInput.focus();
    await priceInput.fill('');
    await sellerPage.keyboard.press('Tab');
    await sellerPage.getByRole('button', { name: 'Put on sale' }).focus();
    await sellerPage.keyboard.press('Enter');
    await expect(sellerPage.getByRole('alert', { name: /^Please fix the following/ })).toBeFocused();
    await sellerPage.emulateMedia({ reducedMotion: 'reduce' });
    await expectAxeClean(sellerPage, `/tickets/${sellCode}/sell error state`);
    await sellerPage.emulateMedia({ reducedMotion: 'no-preference' });
  } finally {
    await Promise.all([sellerCtx.close(), adminCtx.close(), pool.end()]);
  }
});
