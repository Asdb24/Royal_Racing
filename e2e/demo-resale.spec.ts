import { expect, test } from '@playwright/test';
import { createVerifiedUserViaAuth, openPayDb } from './checkout-support';
import { buyPaidOrder, resetSellerDay, seedDemoAdminSession, seedSellerListing, SELLER_DAYS } from './support/resale-seller-fixture';

test('a demo admin can look at a real resale listing but not at the seller or the cancel link', async ({ browser }) => {
  test.setTimeout(120_000);
  const { pool, db } = await openPayDb();
  const sellerCtx = await browser.newContext();
  const demoCtx = await browser.newContext();
  const demoPage = await demoCtx.newPage();
  try {
    const day = await resetSellerDay(pool, SELLER_DAYS.admin);
    const seller = await createVerifiedUserViaAuth(await sellerCtx.newPage(), pool, { prefix: 'rs-demo-s' });
    await seedDemoAdminSession(demoPage, pool, 'rs-demo-adm');
    const order = await buyPaidOrder(pool, db, seller.id, day, [day.seatIds[0]!]);
    const listingId = await seedSellerListing(db, seller.id, order.ticketCodes[0]!, day.priceMinor);

    await demoPage.goto('/admin/resale');
    await expect(demoPage.getByText('View-only in demo mode', { exact: true })).toBeVisible();
    const row = demoPage.locator(`[data-resale-listing-id="${listingId}"]`);
    await expect(row.getByText('Real customer listing. Cancelling is turned off in demo mode.')).toBeVisible();
    await expect(row.getByText(seller.email)).toHaveCount(0);
    await expect(row.getByText('[redacted]')).toBeVisible();
    await expect(row.getByRole('link', { name: /Cancel listing/ })).toHaveCount(0);
  } finally {
    await Promise.all([sellerCtx.close(), demoCtx.close(), pool.end()]);
  }
});
