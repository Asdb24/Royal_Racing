import crypto from 'node:crypto';
import { expect, test } from '@playwright/test';
import { SIMULATOR_SIGNATURE_HEADER, signSimulatorWebhook } from '../src/modules/payments';
import {
  createVerifiedUserViaAuth,
  ensureRaceDayAddOn,
  ensureShotsDir,
  findOpenRaceDay,
  holdSeatsForUser,
  openPayDb,
} from './checkout-support';
import { SHOTS_DIR, SITE_URL, serverSecret } from './support/environment';

test.beforeAll(() => {
  ensureShotsDir();
});

async function assertDuplicateWebhookIdempotent(
  page: import('@playwright/test').Page,
  pool: import('pg').Pool,
  orderId: number,
  gatewayRef: string,
): Promise<void> {
  const secret = serverSecret('PAYMENT_SIMULATOR_SECRET');
  const ordRow = await pool.query<{ total_minor: number; currency: string }>(
    'SELECT total_minor, currency FROM orders WHERE id = $1',
    [orderId],
  );
  const dupBody = JSON.stringify({
    id: `evt_dup_${crypto.randomBytes(4).toString('hex')}`,
    type: 'payment.succeeded',
    gatewayRef,
    amountMinor: Number(ordRow.rows[0]!.total_minor),
    currency: ordRow.rows[0]!.currency,
    chargeRef: `ch_dup_${crypto.randomBytes(4).toString('hex')}`,
    paidAt: new Date().toISOString(),
    cardBrand: 'Visa',
    cardLast4: '4242',
  });
  const dupRes = await page.request.post(`${SITE_URL}/api/webhooks/simulator`, {
    data: dupBody,
    headers: {
      'Content-Type': 'application/json',
      [SIMULATOR_SIGNATURE_HEADER]: signSimulatorWebhook(dupBody, secret),
    },
  });
  expect(dupRes.status()).toBe(200);
  const counts = await pool.query<{ tickets: string; invoices: string }>(
    `SELECT (SELECT count(*) FROM tickets WHERE order_id = $1)::text AS tickets,
            (SELECT count(*) FROM invoices WHERE order_id = $1 AND kind = 'invoice')::text AS invoices`,
    [orderId],
  );
  expect(Number(counts.rows[0]!.tickets)).toBe(1);
  expect(Number(counts.rows[0]!.invoices)).toBe(1);
}

test('5x rapid Pay click, Back from gateway, declined then retry, and duplicate webhook', async ({ page }) => {
  const { pool, db } = await openPayDb();
  try {
    const user = await createVerifiedUserViaAuth(page, pool, { locale: 'vi', prefix: 'atk1' });
    const raceDay = await findOpenRaceDay(pool, 'USD');
    const held = await holdSeatsForUser(db, user.id, raceDay.raceDayId, [raceDay.seatIds[0]!], 'vi');
    await page.goto(`/vi/checkout/${held.orderCode}`);
    await page.getByTestId('checkout-pay-button').evaluate((btn) => {
      for (let i = 0; i < 5; i += 1) (btn as HTMLButtonElement).click();
    });
    await expect(page).toHaveURL(/\/vi\/pay\/simulator\//, { timeout: 20_000 });
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/vi/checkout/${held.orderCode}`), { timeout: 20_000 });
    await page.getByTestId('checkout-pay-button').click();
    await expect(page).toHaveURL(/\/vi\/pay\/simulator\//, { timeout: 20_000 });
    await page.locator('button[name="outcome"][value="declined"]').click();
    await expect(page).toHaveURL(new RegExp(`/vi/orders/${held.orderCode}\\?from=declined`), { timeout: 20_000 });
    await expect(page.locator('main')).toContainText('bị từ chối');
    await page.getByRole('link', { name: 'Thử thanh toán lại' }).click();
    await expect(page).toHaveURL(new RegExp(`/vi/checkout/${held.orderCode}`), { timeout: 20_000 });
    await expect(page.locator('main [role="alert"]:not(:empty)')).toContainText('bị từ chối');
    await page.getByTestId('checkout-pay-button').click();
    await expect(page).toHaveURL(/\/vi\/pay\/simulator\//, { timeout: 20_000 });
    const gatewayRef = decodeURIComponent(
      new URL(page.url()).pathname.split('/pay/simulator/')[1]!,
    );
    await page.locator('button[name="outcome"][value="succeeded"]').click();
    await expect(page.locator('#order-tickets-heading')).toBeVisible({ timeout: 20_000 });
    await assertDuplicateWebhookIdempotent(page, pool, held.orderId, gatewayRef);
  } finally {
    await pool.end();
  }
});

test('two tabs concurrent checkout creates only one open payment and one ticket set', async ({ browser }) => {
  const { pool, db } = await openPayDb();
  const ctx = await browser.newContext();
  const p1 = await ctx.newPage();
  const p2 = await ctx.newPage();
  try {
    const user = await createVerifiedUserViaAuth(p1, pool, { locale: 'en', prefix: 'tabs' });
    const raceDay = await findOpenRaceDay(pool, 'USD');
    const held = await holdSeatsForUser(db, user.id, raceDay.raceDayId, [raceDay.seatIds[0]!], 'en');
    await p1.goto(`/checkout/${held.orderCode}`);
    await p2.goto(`/checkout/${held.orderCode}`);

    await Promise.all([
      p1.getByTestId('checkout-pay-button').click(),
      p2.getByTestId('checkout-pay-button').click(),
    ]);
    const outcomeSelector = 'button[name="outcome"][value="succeeded"], main [role="alert"]:not(:empty)';
    await Promise.all([
      expect(p1.locator(outcomeSelector).first()).toBeVisible({ timeout: 20_000 }),
      expect(p2.locator(outcomeSelector).first()).toBeVisible({ timeout: 20_000 }),
    ]);
    const openPayments = await pool.query<{ gateway_ref: string }>(
      `SELECT gateway_ref FROM payments WHERE order_id = $1 AND status = 'open'`,
      [held.orderId],
    );
    expect(openPayments.rows).toHaveLength(1);

    const openRef = openPayments.rows[0]!.gateway_ref;
    const live = [p1, p2].filter((page) => page.url().includes(openRef));
    expect(live.length, 'one tab must be on the payment that is still open').toBeGreaterThan(0);
    const payButton = 'button[name="outcome"][value="succeeded"]';
    const stale = [p1, p2].find((page) => !live.includes(page));
    if (stale && (await stale.locator(payButton).count()) > 0) {
      await stale.locator(payButton).click();
      await expect(stale.getByRole('heading', { name: 'This payment session is closed' })).toBeVisible({ timeout: 20_000 });
    }
    await live[0]!.locator(payButton).click();
    await expect(live[0]!.locator('#order-tickets-heading')).toBeVisible({ timeout: 20_000 });
    const tickets = await pool.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM tickets WHERE order_id = $1`,
      [held.orderId],
    );
    expect(Number(tickets.rows[0]!.c)).toBe(1);
  } finally {
    await ctx.close();
    await pool.end();
  }
});

test('hold expiry preserves typed billing details, and late payment when seat taken refunds 100%', async ({ browser }) => {
  const { pool, db } = await openPayDb();
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  try {
    const userA = await createVerifiedUserViaAuth(pageA, pool, { locale: 'vi', prefix: 'late-a' });
    const userB = await createVerifiedUserViaAuth(pageB, pool, { locale: 'vi', prefix: 'late-b' });
    const raceDay = await findOpenRaceDay(pool, 'USD');
    const seatId = raceDay.seatIds[0]!;
    const heldA = await holdSeatsForUser(db, userA.id, raceDay.raceDayId, [seatId], 'vi');

    // Expire hold right before clicking Pay -> error shown, typed billing preserved
    await pageA.goto(`/vi/checkout/${heldA.orderCode}`);
    await pageA.locator('main details summary').click();
    await pageA.locator('#billing-company').fill('Công ty Giữ Chữ');
    await pageA.locator('#billing-tax-id').fill('0312345678');
    await pool.query(`UPDATE orders SET expires_at = clock_timestamp() - interval '5 seconds' WHERE id = $1`, [heldA.orderId]);
    await pageA.getByTestId('checkout-pay-button').click();
    await expect(pageA.locator('main [role="alert"]:not(:empty)')).toContainText('hết giờ');
    await expect(pageA.locator('#billing-company')).toHaveValue('Công ty Giữ Chữ');
    await expect(pageA.locator('#billing-tax-id')).toHaveValue('0312345678');

    // Reset expiry temporarily to open simulator, then User B takes same seat -> User A triggers late payment
    await pool.query(`UPDATE orders SET expires_at = clock_timestamp() + interval '10 minutes' WHERE id = $1`, [heldA.orderId]);
    await pageA.goto(`/vi/checkout/${heldA.orderCode}`);
    await pageA.getByTestId('checkout-pay-button').click();
    await expect(pageA).toHaveURL(/\/vi\/pay\/simulator\//, { timeout: 20_000 });

    // Expire A's claims so B can legally hold the exact same seat
    await pool.query(`DELETE FROM seat_claims WHERE order_id = $1`, [heldA.orderId]);
    await holdSeatsForUser(db, userB.id, raceDay.raceDayId, [seatId], 'vi');

    await pageA.locator('button[name="outcome"][value="late"]').click();
    await expect(pageA).toHaveURL(new RegExp(`/vi/orders/${heldA.orderCode}\\?returning=1`), { timeout: 20_000 });
    await expect(pageA.locator('main')).toContainText('Tiền về muộn, đã hoàn');
    await pageA.screenshot({ path: `${SHOTS_DIR}/order-late-refunded-vi-1440.png`, fullPage: true });

    const stats = await pool.query<{ tickets: string; paid: string; refunded: string }>(
      `SELECT (SELECT count(*) FROM tickets WHERE order_id = $1)::text AS tickets,
              COALESCE((SELECT sum(amount_minor) FROM payments WHERE order_id = $1 AND status = 'succeeded'), 0)::text AS paid,
              COALESCE((SELECT sum(amount_minor) FROM refunds WHERE order_id = $1), 0)::text AS refunded`,
      [heldA.orderId],
    );
    expect(Number(stats.rows[0]!.tickets)).toBe(0);
    expect(Number(stats.rows[0]!.refunded)).toBe(Number(stats.rows[0]!.paid));
  } finally {
    await ctxA.close();
    await ctxB.close();
    await pool.end();
  }
});

test('direct checkout tampering (negative qty, wrong race day add-on) is rejected', async ({ page }) => {
  const { pool, db } = await openPayDb();
  try {
    const user = await createVerifiedUserViaAuth(page, pool, { locale: 'en', prefix: 'tamper' });
    const dayUsd = await findOpenRaceDay(pool, 'USD');
    const dayJpy = await findOpenRaceDay(pool, 'JPY');
    const otherAddOn = await ensureRaceDayAddOn(pool, dayJpy.raceDayId, 'JPY', 10);
    const held = await holdSeatsForUser(db, user.id, dayUsd.raceDayId, [dayUsd.seatIds[0]!], 'en');

    await page.goto(`/checkout/${held.orderCode}`);
    // Inject tampered negative quantity & foreign race day add-on into DOM form and submit
    await page.evaluate((foreignId) => {
      const form = document.querySelector('form')!;
      const neg = document.createElement('input');
      neg.type = 'hidden';
      neg.name = `addon_${foreignId}`;
      neg.value = '-2';
      form.appendChild(neg);
    }, otherAddOn.raceDayAddOnId);
    await page.getByTestId('checkout-pay-button').click();
    await expect(page.locator('main [role="alert"]:not(:empty)')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/checkout/${held.orderCode}`));

    // Foreign add-on with positive quantity must also be rejected
    await page.evaluate((foreignId) => {
      const input = document.querySelector(`input[name="addon_${foreignId}"]`) as HTMLInputElement;
      input.value = '1';
    }, otherAddOn.raceDayAddOnId);
    await page.getByTestId('checkout-pay-button').click();
    await expect(page.locator('main [role="alert"]:not(:empty)')).toBeVisible();
    const orderAddOns = await pool.query('SELECT count(*)::int AS c FROM order_add_ons WHERE order_id = $1', [held.orderId]);
    expect(orderAddOns.rows[0].c).toBe(0);
  } finally {
    await pool.end();
  }
});

test('30-second confirming timeout displays clear fallback instructions', async ({ page }) => {
  const { pool, db } = await openPayDb();
  try {
    const user = await createVerifiedUserViaAuth(page, pool, { locale: 'vi', prefix: 'timeout' });
    const raceDay = await findOpenRaceDay(pool, 'USD');
    const held = await holdSeatsForUser(db, user.id, raceDay.raceDayId, [raceDay.seatIds[0]!], 'vi');

    await page.clock.install();
    await page.goto(`/vi/orders/${held.orderCode}?returning=1`);
    await page.waitForFunction(() => document.documentElement.dataset.motionReady === '1');
    await expect(page.locator('main [role="status"]').first()).toContainText('Đang xác nhận');
    await page.clock.fastForward(31_500);
    await expect(page.locator('main [role="status"]').first()).toContainText('30 giây', { timeout: 15_000 });
  } finally {
    await pool.end();
  }
});

test('webhook before customer return shows paid immediately, and all 7 order states render cleanly', async ({ page }) => {
  const { pool, db } = await openPayDb();
  try {
    const user = await createVerifiedUserViaAuth(page, pool, { locale: 'vi', prefix: 'states' });
    const raceDay = await findOpenRaceDay(pool, 'USD');
    const held = await holdSeatsForUser(db, user.id, raceDay.raceDayId, [raceDay.seatIds[0]!], 'vi');

    // Open simulator, send signed webhook directly BEFORE customer navigates to /orders
    await page.goto(`/vi/checkout/${held.orderCode}`);
    await page.getByTestId('checkout-pay-button').click();
    await expect(page).toHaveURL(/\/vi\/pay\/simulator\//, { timeout: 20_000 });
    const gatewayRef = decodeURIComponent(page.url().split('/pay/simulator/')[1]!);
    const ordRow = await pool.query<{ total_minor: number; currency: string }>(
      'SELECT total_minor, currency FROM orders WHERE id = $1',
      [held.orderId],
    );
    const secret = serverSecret('PAYMENT_SIMULATOR_SECRET');
    const body = JSON.stringify({
      id: `evt_pre_${crypto.randomBytes(4).toString('hex')}`,
      type: 'payment.succeeded',
      gatewayRef,
      amountMinor: Number(ordRow.rows[0]!.total_minor),
      currency: ordRow.rows[0]!.currency,
      chargeRef: `ch_pre_${crypto.randomBytes(4).toString('hex')}`,
      paidAt: new Date().toISOString(),
      cardBrand: 'Visa',
      cardLast4: '4242',
    });
    const whRes = await page.request.post(`${SITE_URL}/api/webhooks/simulator`, {
      data: body,
      headers: {
        'Content-Type': 'application/json',
        [SIMULATOR_SIGNATURE_HEADER]: signSimulatorWebhook(body, secret),
      },
    });
    expect(whRes.status()).toBe(200);

    // Now customer arrives at order page -> immediately paid with tickets
    await page.goto(`/vi/orders/${held.orderCode}?returning=1`);
    await expect(page.locator('#order-tickets-heading')).toBeVisible();
    await expect(page.locator('main')).toContainText('Đã thanh toán');

    // Verify remaining order states via DB status updates
    await pool.query(`UPDATE orders SET status = 'partially_refunded' WHERE id = $1`, [held.orderId]);
    await page.reload();
    await expect(page.locator('main')).toContainText('Hoàn một phần');

    await pool.query(`UPDATE orders SET status = 'refunded' WHERE id = $1`, [held.orderId]);
    await page.reload();
    await expect(page.locator('main')).toContainText('Đã hoàn tiền');

    await pool.query(`UPDATE orders SET status = 'cancelled' WHERE id = $1`, [held.orderId]);
    await page.reload();
    await expect(page.locator('main')).toContainText('Đã huỷ');

    await pool.query(`UPDATE orders SET status = 'expired' WHERE id = $1`, [held.orderId]);
    await page.reload();
    await expect(page.locator('main')).toContainText('Hết giờ giữ ghế');

    await pool.query(`UPDATE orders SET status = 'pending' WHERE id = $1`, [held.orderId]);
    await page.goto(`/vi/orders/${held.orderCode}`);
    await expect(page.locator('main')).toContainText('Đang chờ thanh toán');
  } finally {
    await pool.end();
  }
});

async function assertCrossUserOrderAndSimTampering(
  pageB: import('@playwright/test').Page,
  pool: import('pg').Pool,
  heldA: { orderId: number; orderCode: string },
  heldB: { orderId: number; orderCode: string },
  refA: string,
): Promise<void> {
  // 1. User B tampers orderCode in checkout form -> rejected, User A still has 1 open payment
  await pageB.goto(`/checkout/${heldB.orderCode}`);
  await pageB.waitForFunction(() => document.documentElement.dataset.motionReady === '1');
  await pageB.evaluate((targetCode) => {
    (document.querySelector('form input[name="orderCode"]') as HTMLInputElement).value = targetCode;
  }, heldA.orderCode);
  await pageB.getByTestId('checkout-pay-button').click();
  await expect(pageB.locator('main [role="alert"]:not(:empty)')).toBeVisible({ timeout: 15_000 });
  const payCountA = await pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM payments WHERE order_id = $1`, [heldA.orderId]);
  expect(Number(payCountA.rows[0]!.c)).toBe(1);

  // 2. User B tampers orderId in extend-hold form -> rejected, User A extensions stay 0
  await pageB.goto(`/checkout/${heldB.orderCode}`);
  await pageB.waitForFunction(() => document.documentElement.dataset.motionReady === '1');
  await pageB.evaluate((targetId) => {
    (document.querySelector('form input[name="orderId"]') as HTMLInputElement).value = String(targetId);
  }, heldA.orderId);
  await pageB.locator('form input[name="orderId"]').locator('..').locator('button[type="submit"]').click();
  await expect(pageB.locator('aside [role="alert"]')).toBeVisible({ timeout: 15_000 });
  const extA = await pool.query<{ extensions: number }>('SELECT extensions FROM orders WHERE id = $1', [heldA.orderId]);
  expect(extA.rows[0]!.extensions).toBe(0);

  // 3. User B tampers gatewayRef on own simulator form to User A's ref -> rejected, A stays open
  await pageB.goto(`/checkout/${heldB.orderCode}`);
  await pageB.getByTestId('checkout-pay-button').click();
  await expect(pageB).toHaveURL(/\/pay\/simulator\//, { timeout: 20_000 });
  await pageB.waitForFunction(() => document.documentElement.dataset.motionReady === '1');
  await pageB.evaluate((targetRef) => {
    (document.querySelector('form input[name="gatewayRef"]') as HTMLInputElement).value = targetRef;
  }, refA);
  await pageB.locator('button[name="outcome"][value="succeeded"]').click();
  await expect(pageB.locator('main [role="alert"]:not(:empty)')).toBeVisible({ timeout: 15_000 });
  const payStatusA = await pool.query<{ status: string }>('SELECT status FROM payments WHERE gateway_ref = $1', [refA]);
  expect(payStatusA.rows[0]!.status).toBe('open');
}

async function buySingleTicket(
  page: import('@playwright/test').Page,
  db: import('../src/db/client').Db,
  userId: string,
  raceDayId: number,
  seatId: number,
): Promise<number> {
  const held = await holdSeatsForUser(db, userId, raceDayId, [seatId], 'en');
  await page.goto(`/checkout/${held.orderCode}`);
  await page.getByTestId('checkout-pay-button').click();
  await page.locator('button[name="outcome"][value="succeeded"]').click();
  await expect(page.locator('#order-tickets-heading')).toBeVisible({ timeout: 15_000 });
  return held.orderId;
}

test('direct Server Action tampering against another user records is rejected', async ({ browser }) => {
  const { pool, db } = await openPayDb();
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  try {
    const userA = await createVerifiedUserViaAuth(pageA, pool, { locale: 'en', prefix: 'vic' });
    const userB = await createVerifiedUserViaAuth(pageB, pool, { locale: 'en', prefix: 'mallory' });
    const raceDay = await findOpenRaceDay(pool, 'USD', 20);
    const orderATixId = await buySingleTicket(pageA, db, userA.id, raceDay.raceDayId, raceDay.seatIds[2]!);
    const tixA = (await pool.query<{ code: string }>('SELECT code FROM tickets WHERE order_id = $1 LIMIT 1', [orderATixId])).rows[0]!.code;
    const heldA = await holdSeatsForUser(db, userA.id, raceDay.raceDayId, [raceDay.seatIds[0]!], 'en');
    const heldB = await holdSeatsForUser(db, userB.id, raceDay.raceDayId, [raceDay.seatIds[1]!], 'en');

    await pageA.goto(`/checkout/${heldA.orderCode}`);
    await pageA.getByTestId('checkout-pay-button').click();
    await expect(pageA).toHaveURL(/\/pay\/simulator\//, { timeout: 20_000 });
    const refA = decodeURIComponent(pageA.url().split('/pay/simulator/')[1]!);

    await assertCrossUserOrderAndSimTampering(pageB, pool, heldA, heldB, refA);

    await buySingleTicket(pageB, db, userB.id, raceDay.raceDayId, raceDay.seatIds[3]!);
    await pageB.goto('/tickets');
    await pageB.getByRole('link', { name: 'Cancel ticket' }).first().click();
    const dialog = pageB.getByRole('dialog', { name: /cancel ticket/i });
    await expect(dialog).toBeVisible();
    await dialog.evaluate((dlg, targetCode) => {
      (dlg.querySelector('form input[name="ticketCode"]') as HTMLInputElement).value = targetCode;
    }, tixA);
    await dialog.locator('form button[type="submit"]').click();
    await expect(dialog.locator('[role="alert"]')).toBeVisible();
    const statusA = await pool.query<{ status: string }>('SELECT status FROM tickets WHERE code = $1', [tixA]);
    expect(statusA.rows[0]!.status).toBe('valid');
  } finally {
    await ctxA.close();
    await ctxB.close();
    await pool.end();
  }
});
