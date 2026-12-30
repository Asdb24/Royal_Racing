import { expect, test } from '@playwright/test';
import { createVerifiedUserViaAuth, openPayDb } from './checkout-support';
import {
  buyPaidOrder,
  resetSellerDay,
  seedAdminSession,
  seedDemoAdminSession,
  seedHeldListing,
  seedPendingTransfer,
  seedSellerListing,
  seedSoldListing,
  SELLER_DAYS,
} from './support/resale-seller-fixture';

test('seller can list a ticket, validate price caps, and take it off sale', async ({ page }) => {
  test.setTimeout(120_000);
  const { pool, db } = await openPayDb();
  try {
    const day = await resetSellerDay(pool, SELLER_DAYS.flow);
    const seller = await createVerifiedUserViaAuth(page, pool, { prefix: 'rs-flow' });
    const order = await buyPaidOrder(pool, db, seller.id, day, [day.seatIds[0]!]);
    const ticketCode = order.ticketCodes[0]!;

    await page.goto('/tickets');
    await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
    const card = page.locator(`[data-ticket-code="${ticketCode}"]`);
    await card.getByRole('link', { name: /Sell this ticket/ }).click();

    await expect(page).toHaveURL(new RegExp(`/tickets/${ticketCode}/sell`));
    await expect(page.getByRole('heading', { name: `Sell ticket ${ticketCode}` })).toBeVisible();
    await expect(page.getByText('Before you put this ticket on sale')).toBeVisible();

    const priceField = page.getByLabel(/Sale price/);
    const overMax = day.currency === 'JPY' ? String(day.priceMinor + 100) : String((day.priceMinor + 100) / 100);
    await priceField.fill(overMax);
    await page.getByRole('button', { name: 'Put on sale' }).click();

    const errSummary = page.getByRole('alert', { name: /^Please fix the following/ });
    await expect(errSummary).toBeVisible();
    await expect(priceField).toHaveValue(overMax);

    const validPrice = day.currency === 'JPY' ? String(day.priceMinor - 100) : ((day.priceMinor - 100) / 100).toFixed(2);
    await priceField.fill(validPrice);
    await page.getByRole('button', { name: 'Put on sale' }).click();

    await expect(page).toHaveURL(new RegExp(`/tickets\\?resale=listed&code=${ticketCode}`));
    await expect(page.getByText(`Ticket ${ticketCode} is now on sale.`)).toBeVisible();
    await expect(card.getByText('On sale', { exact: true })).toBeVisible();
    await expect(card.getByText(/will not open the gate/i)).toBeVisible();

    await card.getByRole('button', { name: /Take off sale/ }).click();
    await expect(page.getByText('Ticket taken off sale. Your QR code works at the gate again.')).toBeVisible();
    await expect(card.getByRole('link', { name: /Sell this ticket/ })).toBeVisible();
  } finally {
    await pool.end();
  }
});

test('account shows active/sold resale listings and tickets show buyer-paying and ineligible reasons', async ({ browser }) => {
  test.setTimeout(120_000);
  const { pool, db } = await openPayDb();
  const sellerCtx = await browser.newContext();
  const buyerCtx = await browser.newContext();
  const sellerPage = await sellerCtx.newPage();
  const buyerPage = await buyerCtx.newPage();
  try {
    const day = await resetSellerDay(pool, SELLER_DAYS.states);
    const seller = await createVerifiedUserViaAuth(sellerPage, pool, { prefix: 'rs-stat' });
    const buyer = await createVerifiedUserViaAuth(buyerPage, pool, { prefix: 'rs-buy' });
    const order = await buyPaidOrder(pool, db, seller.id, day, [
      day.seatIds[0]!,
      day.seatIds[1]!,
      day.seatIds[2]!,
    ]);
    const [heldCode, soldCode, transferCode] = order.ticketCodes as [string, string, string];

    // Holding a second ticket lets go of the first, so the sale has to finish before the hold starts.
    await seedSoldListing(pool, db, seller.id, buyer.id, soldCode, day.priceMinor);
    await seedHeldListing(pool, db, seller.id, buyer.id, heldCode, day.priceMinor);
    await seedPendingTransfer(db, seller.id, transferCode, buyer.email);

    await sellerPage.goto('/tickets');
    await expect(sellerPage.locator('html')).toHaveAttribute('data-motion-ready', '1');
    const heldCard = sellerPage.locator(`[data-ticket-code="${heldCode}"]`);
    await expect(heldCard.getByText('Buyer paying')).toBeVisible();
    await expect(heldCard.getByRole('button', { name: /Take off sale/ })).toHaveCount(0);

    const transferCard = sellerPage.locator(`[data-ticket-code="${transferCode}"]`);
    await expect(transferCard.getByText(/Take back the pending transfer first/i)).toBeVisible();
    await expect(transferCard.getByRole('link', { name: /Sell this ticket/ })).toHaveCount(0);

    await sellerPage.goto('/account');
    const resaleSection = sellerPage.locator('section[aria-labelledby="account-resale-heading"]');
    await expect(resaleSection.getByText('Currently on sale')).toBeVisible();
    await expect(resaleSection.getByText('Sold tickets')).toBeVisible();
    await expect(resaleSection.getByRole('link', { name: /View order and refund/ })).toHaveAttribute(
      'href',
      new RegExp(`/orders/${order.orderCode}`),
    );
  } finally {
    await Promise.all([sellerCtx.close(), buyerCtx.close(), pool.end()]);
  }
});

test('admin can view, filter, cancel resale listing with audit log, and see order warning; demo admin is read-only', async ({ browser }) => {
  test.setTimeout(120_000);
  const { pool, db } = await openPayDb();
  const sellerCtx = await browser.newContext();
  const adminCtx = await browser.newContext();
  const demoCtx = await browser.newContext();
  const sellerPage = await sellerCtx.newPage();
  const adminPage = await adminCtx.newPage();
  const demoPage = await demoCtx.newPage();
  try {
    const day = await resetSellerDay(pool, SELLER_DAYS.admin);
    const seller = await createVerifiedUserViaAuth(sellerPage, pool, { prefix: 'rs-adm-s' });
    await seedAdminSession(adminPage, pool, 'rs-adm');
    await seedDemoAdminSession(demoPage, pool, 'rs-demo-adm');

    const order = await buyPaidOrder(pool, db, seller.id, day, [day.seatIds[0]!]);
    const listingId = await seedSellerListing(db, seller.id, order.ticketCodes[0]!, day.priceMinor);

    await demoPage.goto('/admin/resale');
    await expect(demoPage.getByText('View-only in demo mode', { exact: true })).toBeVisible();
    const demoRow = demoPage.locator(`[data-resale-listing-id="${listingId}"]`);
    await expect(demoRow.getByText('Real customer listing. Cancelling is turned off in demo mode.')).toBeVisible();
    await expect(demoRow.getByText(seller.email)).toHaveCount(0);
    await expect(demoRow.getByText('[redacted]')).toBeVisible();
    await expect(demoRow.getByRole('link', { name: /Cancel listing/ })).toHaveCount(0);

    await adminPage.goto(`/admin/orders/${order.orderCode}`);
    await expect(adminPage.getByText('Tickets on this order are listed for resale')).toBeVisible();
    await expect(adminPage.getByText(/On resale/i)).toBeVisible();

    await adminPage.goto('/admin/resale?status=listed');
    await adminPage.locator(`[data-resale-listing-id="${listingId}"]`).getByRole('link', { name: /Cancel listing/ }).click();
    await expect(adminPage).toHaveURL(new RegExp(`/admin/resale/${listingId}/cancel`));

    await adminPage.getByRole('button', { name: 'Confirm cancel listing' }).click();
    await expect(adminPage.getByRole('alert', { name: /^Please fix the following/ })).toBeVisible();

    await adminPage.getByLabel(/Internal reason/).fill('Cancelled during E2E verification.');
    await adminPage.getByRole('button', { name: 'Confirm cancel listing' }).click();
    await expect(adminPage).toHaveURL(new RegExp(`/admin/resale\\?cancelled=${listingId}`));
    await expect(adminPage.getByText(`Resale listing #${listingId} cancelled and recorded in the audit log.`)).toBeVisible();

    await adminPage.goto('/admin/audit?entity=resale_listing');
    const auditRow = adminPage.locator('li', { hasText: `#${listingId}` }).first();
    await expect(auditRow.getByText('Cancelled resale listing')).toBeVisible();
  } finally {
    await Promise.all([sellerCtx.close(), adminCtx.close(), demoCtx.close(), pool.end()]);
  }
});

test('sell, withdraw, and admin cancel work with JavaScript disabled', async ({ browser }) => {
  test.setTimeout(120_000);
  const { pool, db } = await openPayDb();
  const sellerSetupCtx = await browser.newContext();
  const sellerSetupPage = await sellerSetupCtx.newPage();
  const adminSetupCtx = await browser.newContext();
  const adminSetupPage = await adminSetupCtx.newPage();
  const noJsCtx = await browser.newContext({ javaScriptEnabled: false });
  const noJsPage = await noJsCtx.newPage();
  const adminNoJsCtx = await browser.newContext({ javaScriptEnabled: false });
  const adminNoJsPage = await adminNoJsCtx.newPage();
  try {
    const day = await resetSellerDay(pool, SELLER_DAYS.noJs);
    const seller = await createVerifiedUserViaAuth(sellerSetupPage, pool, { prefix: 'rs-nojs' });
    await seedAdminSession(adminSetupPage, pool, 'rs-nojs-adm');
    await noJsCtx.addCookies(await sellerSetupCtx.cookies());
    await adminNoJsCtx.addCookies(await adminSetupCtx.cookies());
    const order = await buyPaidOrder(pool, db, seller.id, day, [day.seatIds[0]!]);
    const ticketCode = order.ticketCodes[0]!;

    await noJsPage.goto(`/tickets/${ticketCode}/sell`);
    const overMax = day.currency === 'JPY' ? String(day.priceMinor + 100) : ((day.priceMinor + 100) / 100).toFixed(2);
    await noJsPage.getByLabel(/Sale price/).fill(overMax);
    await noJsPage.getByRole('button', { name: 'Put on sale' }).click();
    await expect(noJsPage.getByRole('alert', { name: /^Please fix the following/ })).toBeVisible();
    await expect(noJsPage.getByLabel(/Sale price/)).toHaveValue(overMax);

    const validPrice = day.currency === 'JPY' ? String(day.priceMinor) : (day.priceMinor / 100).toFixed(2);
    await noJsPage.getByLabel(/Sale price/).fill(validPrice);
    await noJsPage.getByRole('button', { name: 'Put on sale' }).click();
    await expect(noJsPage).toHaveURL(new RegExp(`/tickets\\?resale=listed&code=${ticketCode}`));

    await noJsPage.locator(`[data-ticket-code="${ticketCode}"]`).getByRole('button', { name: /Take off sale/ }).click();
    await expect(noJsPage.getByText('Ticket taken off sale. Your QR code works at the gate again.')).toBeVisible();

    const listingId = await seedSellerListing(db, seller.id, ticketCode, day.priceMinor);
    await adminNoJsPage.goto(`/admin/resale/${listingId}/cancel`);
    await adminNoJsPage.getByRole('button', { name: 'Confirm cancel listing' }).click();
    await expect(adminNoJsPage.getByRole('alert', { name: /^Please fix the following/ })).toBeVisible();

    await adminNoJsPage.getByLabel(/Internal reason/).fill('Cancelled without JS.');
    await adminNoJsPage.getByRole('button', { name: 'Confirm cancel listing' }).click();
    await expect(adminNoJsPage).toHaveURL(new RegExp(`/admin/resale\\?cancelled=${listingId}`));
    await expect(adminNoJsPage.getByText(`Resale listing #${listingId} cancelled and recorded in the audit log.`)).toBeVisible();
  } finally {
    await Promise.all([
      sellerSetupCtx.close(),
      adminSetupCtx.close(),
      noJsCtx.close(),
      adminNoJsCtx.close(),
      pool.end(),
    ]);
  }
});
