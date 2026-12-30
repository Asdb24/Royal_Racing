import { expect, test } from '@playwright/test';
import { createVerifiedUserViaAuth, openPayDb } from './checkout-support';
import { waitForSettledColours } from './support/admin-page-checks';
import {
  RESALE_BUYER_DAYS,
  createDbSeller,
  loadResaleDay,
  randomOrderCode,
  resetResaleBuyerDays,
  seedResaleListing,
} from './support/resale-buyer-fixture';

async function resetBeforeTest(): Promise<void> {
  const payDb = await openPayDb();
  try {
    await resetResaleBuyerDays(payDb.pool, RESALE_BUYER_DAYS);
  } finally {
    await payDb.pool.end();
  }
}

test.beforeEach(resetBeforeTest);

test('race day link opens filtered market, filters, sort, and Show more work', async ({ page }) => {
  test.setTimeout(180_000);
  const payDb = await openPayDb();
  try {
    const dayA = await loadResaleDay(payDb.pool, RESALE_BUYER_DAYS[0], 'main');
    const dayB = await loadResaleDay(payDb.pool, RESALE_BUYER_DAYS[1], 'finish');
    const seller = await createDbSeller(payDb.pool);
    for (let i = 0; i < 21; i++) {
      // One buyer may hold only six tickets a day, so each listing here has its own seller.
      await seedResaleListing(payDb, {
        day: dayA, sellerId: await createDbSeller(payDb.pool), seatIndex: i,
        askPriceMinor: Math.max(100, dayA.priceMinor - i * 100), listedMinutesAgo: i,
      });
    }
    await seedResaleListing(payDb, { day: dayB, sellerId: seller, seatIndex: 0, askPriceMinor: dayB.priceMinor });

    await page.goto(`/race-days/${dayA.slug}`);
    await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
    const banner = page.locator('section[aria-labelledby="race-day-resale-heading"]');
    await banner.getByRole('link', { name: 'View resale tickets' }).click();

    await expect(page).toHaveURL(new RegExp(`/resale\\?raceDay=${dayA.slug}`));
    await expect(page.getByText('Showing 20 tickets')).toBeVisible();
    await page.getByRole('link', { name: 'Show more tickets' }).click();
    await expect(page).toHaveURL(/cursor=/);
    await expect(page.getByText('Showing 1 ticket')).toBeVisible();

    await page.goto(`/resale?raceDay=${dayB.slug}&sort=recent`);
    await expect(page.getByText('Showing 1 ticket')).toBeVisible();
    await page.goto('/resale?raceDay=no-such-day');
    await expect(page.getByText('No tickets match your filters.')).toBeVisible();
  } finally {
    await payDb.pool.end();
  }
});

test('buyer holds, checks out with resale rules, pays via simulator, and sees resale order', async ({ page }) => {
  test.setTimeout(180_000);
  const payDb = await openPayDb();
  try {
    const day = await loadResaleDay(payDb.pool, RESALE_BUYER_DAYS[0], 'main');
    const seller = await createDbSeller(payDb.pool);
    const seeded = await seedResaleListing(payDb, { day, sellerId: seller, seatIndex: 0, askPriceMinor: Math.max(100, day.priceMinor - 1000) });
    await createVerifiedUserViaAuth(page, payDb.pool, { prefix: 'rs-buy' });

    await page.goto(`/resale/${seeded.listingId}`);
    await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
    await expect(page.getByRole('heading', { name: 'How buying a resale ticket works' })).toBeVisible();
    await page.getByRole('button', { name: 'Hold ticket and go to checkout' }).click();

    await expect(page).toHaveURL(/\/checkout\/RR[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}/, { timeout: 20_000 });
    await expect(page.getByText('Add-ons cannot be added to a resale ticket order.')).toBeVisible();
    await expect(page.getByText('Resale holds cannot be extended so the seller is not kept waiting.')).toBeVisible();
    await page.getByTestId('checkout-pay-button').click();

    await expect(page).toHaveURL(/\/pay\/simulator\//, { timeout: 20_000 });
    await page.locator('button[name="outcome"][value="succeeded"]').click();
    await expect(page.locator('#order-tickets-heading')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Issued with a brand-new ticket code.')).toBeVisible();
  } finally {
    await payDb.pool.end();
  }
});

test('signed out, held, sold, and withdrawn listings explain what to do next', async ({ page }) => {
  test.setTimeout(120_000);
  const payDb = await openPayDb();
  try {
    const day = await loadResaleDay(payDb.pool, RESALE_BUYER_DAYS[2], 'main');
    const seller = await createDbSeller(payDb.pool);
    const open = await seedResaleListing(payDb, { day, sellerId: seller, seatIndex: 0 });
    const held = await seedResaleListing(payDb, { day, sellerId: seller, seatIndex: 1, status: 'held' });
    const sold = await seedResaleListing(payDb, { day, sellerId: seller, seatIndex: 2, status: 'sold' });
    const withdrawn = await seedResaleListing(payDb, { day, sellerId: seller, seatIndex: 3, status: 'withdrawn' });

    await page.goto(`/resale/${open.listingId}`);
    await expect(page.getByRole('link', { name: 'Sign in and return here' })).toHaveAttribute('href', new RegExp(`next=%2Fresale%2F${open.listingId}`));

    const missingRes = await page.goto(`/resale/${withdrawn.listingId}`);
    expect(missingRes?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'This resale ticket is no longer available' })).toBeVisible();

    await page.goto(`/resale/${held.listingId}`);
    await expect(page.getByText('Another buyer is checking out')).toBeVisible();
    await page.goto(`/resale/${sold.listingId}`);
    await expect(page.getByText('This ticket has been sold')).toBeVisible();
  } finally {
    await payDb.pool.end();
  }
});

test('unverified, daily limit, own ticket, and stale hold states recover cleanly', async ({ page }) => {
  test.setTimeout(120_000);
  const payDb = await openPayDb();
  try {
    const day = await loadResaleDay(payDb.pool, RESALE_BUYER_DAYS[2], 'main');
    const seller = await createDbSeller(payDb.pool);
    const open = await seedResaleListing(payDb, { day, sellerId: seller, seatIndex: 0 });
    const user = await createVerifiedUserViaAuth(page, payDb.pool, { prefix: 'rs-unv' });

    await payDb.pool.query('UPDATE users SET email_verified = false WHERE id = $1', [user.id]);
    await page.goto(`/resale/${open.listingId}`);
    await expect(page.getByText('Verify your email first')).toBeVisible();

    await payDb.pool.query('UPDATE users SET email_verified = true WHERE id = $1', [user.id]);
    const ord = await payDb.pool.query<{ id: number }>(
      `INSERT INTO orders (code, user_id, race_day_id, status, currency, total_minor, add_ons_minor, tax_rate_bps, locale, expires_at)
       VALUES ($1, $2, $3, 'paid', $4::currency, 1000, 0, 1000, 'en', clock_timestamp() + interval '1 day') RETURNING id`,
      [randomOrderCode(), user.id, day.raceDayId, day.currency],
    );
    for (let i = 4; i < 10; i++) {
      await payDb.pool.query(
        `INSERT INTO seat_claims (race_day_id, seat_id, order_id, user_id, state, expires_at) VALUES ($1, $2, $3, $4, 'sold', NULL)`,
        [day.raceDayId, day.seatIds[i]!, ord.rows[0]!.id, user.id],
      );
    }
    await page.goto(`/resale/${open.listingId}`);
    await expect(page.getByText('Daily ticket limit reached')).toBeVisible();

    await payDb.pool.query(`UPDATE resale_listings SET seller_user_id = $1 WHERE id = $2`, [user.id, open.listingId]);
    await page.goto(`/resale/${open.listingId}`);
    await expect(page.getByText('This is your own listing')).toBeVisible();
  } finally {
    await payDb.pool.end();
  }
});

test('stale listing hold error refreshes itself on the detail page', async ({ page }) => {
  const payDb = await openPayDb();
  try {
    const day = await loadResaleDay(payDb.pool, RESALE_BUYER_DAYS[2], 'main');
    const seller = await createDbSeller(payDb.pool);
    const raceListing = await seedResaleListing(payDb, { day, sellerId: seller, seatIndex: 10 });
    await createVerifiedUserViaAuth(page, payDb.pool, { prefix: 'rs-b2' });
    await page.goto(`/resale/${raceListing.listingId}`);
    await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
    const otherOrder = await payDb.pool.query<{ id: number }>(
      `INSERT INTO orders (code, user_id, race_day_id, status, currency, total_minor, add_ons_minor, tax_rate_bps, locale, expires_at)
       VALUES ($1, $2, $3, 'pending', $4::currency, $5, 0, 1000, 'en', clock_timestamp() + interval '10 minutes') RETURNING id`,
      [randomOrderCode(), await createDbSeller(payDb.pool), day.raceDayId, day.currency, raceListing.askPriceMinor],
    );
    await payDb.pool.query(
      `UPDATE resale_listings SET status = 'held', held_by_order_id = $1, hold_expires_at = clock_timestamp() + interval '10 minutes' WHERE id = $2`,
      [otherOrder.rows[0]!.id, raceListing.listingId],
    );
    await page.getByRole('button', { name: 'Hold ticket and go to checkout' }).click();
    await expect(page.getByText('Could not hold this ticket')).toBeVisible();
    await expect(page.getByText('Another buyer is checking out')).toBeVisible();
    await waitForSettledColours(page);

    await payDb.pool.query(
      `UPDATE resale_listings SET status = 'listed', held_by_order_id = NULL, hold_expires_at = NULL WHERE id = $1`,
      [raceListing.listingId],
    );
    await page.getByRole('link', { name: 'Check availability again' }).click();
    await expect(page.getByRole('button', { name: 'Hold ticket and go to checkout' })).toBeVisible();
    await expect(page.getByText('Could not hold this ticket')).toBeHidden();
  } finally {
    await payDb.pool.end();
  }
});

test.describe('resale buyer without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('filter and hold form work without JavaScript', async ({ page }) => {
    const payDb = await openPayDb();
    try {
      const day = await loadResaleDay(payDb.pool, RESALE_BUYER_DAYS[1], 'main');
      const seller = await createDbSeller(payDb.pool);
      const seeded = await seedResaleListing(payDb, { day, sellerId: seller, seatIndex: 0 });
      await createVerifiedUserViaAuth(page, payDb.pool, { prefix: 'rs-nojs' });

      await page.goto('/resale');
      await page.locator('select[name="raceDay"]').selectOption(day.slug);
      await page.getByRole('button', { name: 'Apply filters' }).click();
      await expect(page).toHaveURL(new RegExp(`raceDay=${day.slug}`));
      await page.getByRole('link', { name: /Buy ticket/ }).first().click();
      await expect(page).toHaveURL(new RegExp(`/resale/${seeded.listingId}$`));
      await page.getByRole('button', { name: 'Hold ticket and go to checkout' }).click();
      await expect(page).toHaveURL(/\/checkout\/RR[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}/);
    } finally {
      await payDb.pool.end();
    }
  });
});

test('keyboard navigation completes resale hold flow', async ({ page }) => {
  const payDb = await openPayDb();
  try {
    const day = await loadResaleDay(payDb.pool, RESALE_BUYER_DAYS[0], 'main');
    const seller = await createDbSeller(payDb.pool);
    const seeded = await seedResaleListing(payDb, { day, sellerId: seller, seatIndex: 0 });
    await createVerifiedUserViaAuth(page, payDb.pool, { prefix: 'rs-kbd' });

    await page.goto(`/resale/${seeded.listingId}`);
    await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
    const holdBtn = page.getByRole('button', { name: 'Hold ticket and go to checkout' });
    await holdBtn.focus();
    await expect(holdBtn).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/checkout\/RR[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}/, { timeout: 20_000 });
  } finally {
    await payDb.pool.end();
  }
});
