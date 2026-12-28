import { expect, test } from '@playwright/test';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { startSmtpCatcher, waitForMail, type SmtpCatcher } from './account-smtp';
import {
  BASE_URL,
  REPORTS_DIR,
  createVerifiedUserViaAuth,
  ensureReportsDir,
  ensureRaceDayAddOn,
  findOpenRaceDay,
  holdSeatsForUser,
  openPayDb,
} from './checkout-support';

let smtp: SmtpCatcher;

test.beforeAll(async () => {
  ensureReportsDir();
  smtp = await startSmtpCatcher(10265, 10266);
});

test.afterAll(async () => {
  await smtp?.close();
});

async function extractPdfText(bytes: Buffer): Promise<string> {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0 });
  const doc = await task.promise;
  try {
    const parts: string[] = [];
    for (let p = 1; p <= doc.numPages; p += 1) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      for (const item of tc.items) {
        if ('str' in item) parts.push(item.str);
      }
    }
    return parts.join(' ');
  } finally {
    await task.destroy();
  }
}

function formatExpectedMoney(minor: number, currency: 'USD' | 'JPY'): string {
  if (currency === 'JPY') {
    return `¥${minor.toLocaleString('en-US')}`;
  }
  const whole = Math.floor(minor / 100);
  const cents = minor % 100;
  return cents === 0
    ? `$${whole.toLocaleString('en-US')}`
    : `$${whole.toLocaleString('en-US')}.${String(cents).padStart(2, '0')}`;
}

async function capturePair(
  page: import('@playwright/test').Page,
  namePrefix: string,
  includeMobile = true,
): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${REPORTS_DIR}/${namePrefix}-1440.png`, fullPage: true });
  if (includeMobile) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: `${REPORTS_DIR}/${namePrefix}-390.png`, fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
  }
}

async function runHappyPurchaseFlow(
  page: import('@playwright/test').Page,
  pool: import('pg').Pool,
  db: import('../src/db/client').Db,
  currency: 'USD' | 'JPY',
): Promise<void> {
  const locale = currency === 'JPY' ? 'ja' : 'vi';
  const prefix = locale === 'ja' ? '/ja' : '/vi';
  const user = await createVerifiedUserViaAuth(page, pool, {
    name: currency === 'JPY' ? '田中 健太' : 'Nguyễn Minh Anh',
    locale,
    prefix: `happy-${currency.toLowerCase()}`,
  });
  const raceDay = await findOpenRaceDay(pool, currency);
  const addOn = await ensureRaceDayAddOn(pool, raceDay.raceDayId, currency, 10);
  const held = await holdSeatsForUser(db, user.id, raceDay.raceDayId, [raceDay.seatIds[0]!], locale);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${prefix}/checkout/${held.orderCode}`);
  const headings = await page.locator('main h2').allTextContents();
  expect(headings[0]).toMatch(/1\./);
  expect(headings[1]).toMatch(/2\./);
  expect(headings[2]).toMatch(/3\./);
  if (locale === 'vi') {
    await expect(page.locator('main').getByText('Đây là bản demo, không trừ tiền thật.').first()).toBeVisible();
  }

  await page.locator(`#addon-${addOn.raceDayAddOnId}`).selectOption('1');
  await page.locator('main details summary').click();
  await page.locator('#billing-company').fill(currency === 'JPY' ? '株式会社ロイヤルデモ' : 'Công ty Demo');
  await capturePair(page, `checkout-${locale}`);

  await page.getByTestId('checkout-pay-button').click();
  await expect(page).toHaveURL(new RegExp(`${prefix}/pay/simulator/`), { timeout: 20_000 });
  await expect(page.locator('input[autocomplete="cc-number"], input[name*="card"]')).toHaveCount(0);
  await capturePair(page, `simulator-${locale}`, locale === 'vi');

  await page.locator('button[name="outcome"][value="succeeded"]').click();
  await expect(page).toHaveURL(new RegExp(`${prefix}/orders/${held.orderCode}\\?returning=1`), { timeout: 20_000 });
  const confirming = page.locator('main [role="status"]').first();
  if (await confirming.isVisible()) {
    await page.screenshot({ path: `${REPORTS_DIR}/order-confirming-${locale}-1440.png` });
  }
  await expect(page.locator('#order-tickets-heading')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(750);
  await capturePair(page, `order-paid-${locale}`);

  await verifyTotalsParity(page, pool, held.orderId, held.orderCode, addOn.priceMinor, currency, locale, user.email);
  await page.reload();
  await expect(page.locator('#order-tickets-heading')).toBeVisible();
  expect(await page.locator('[data-reveal-item="1"][data-animate="true"]').count()).toBe(0);
}

async function verifyTotalsParity(
  page: import('@playwright/test').Page,
  pool: import('pg').Pool,
  orderId: number,
  orderCode: string,
  expectedAddOnsMinor: number,
  currency: 'USD' | 'JPY',
  locale: 'ja' | 'vi',
  email: string,
): Promise<void> {
  const ordRow = await pool.query<{ total_minor: number; add_ons_minor: number; status: string }>(
    'SELECT total_minor, add_ons_minor, status FROM orders WHERE code = $1',
    [orderCode],
  );
  expect(ordRow.rows[0]?.status).toBe('paid');
  expect(Number(ordRow.rows[0]?.add_ons_minor)).toBe(expectedAddOnsMinor);
  const dbTotal = Number(ordRow.rows[0]!.total_minor);
  const payRow = await pool.query<{ amount_minor: number }>(
    'SELECT amount_minor FROM payments WHERE order_id = $1 AND status = $2',
    [orderId, 'succeeded'],
  );
  expect(Number(payRow.rows[0]!.amount_minor)).toBe(dbTotal);
  const invRow = await pool.query<{ number: string; total_minor: number }>(
    'SELECT number, total_minor FROM invoices WHERE order_id = $1 AND kind = $2',
    [orderId, 'invoice'],
  );
  expect(Number(invRow.rows[0]!.total_minor)).toBe(dbTotal);

  const expectedText = formatExpectedMoney(dbTotal, currency);
  await expect(page.locator('#order-summary-heading').locator('..')).toContainText(expectedText);
  const pdfRes = await page.request.get(`${BASE_URL}/api/invoices/${invRow.rows[0]!.number}?locale=${locale}`);
  expect(pdfRes.status()).toBe(200);
  const pdfText = await extractPdfText(await pdfRes.body());
  expect(pdfText).toContain(expectedText);
  expect(pdfText).toContain(orderCode);
  const mail = await waitForMail(smtp.apiUrl, email, orderCode, 15_000);
  expect(mail.decoded).toContain(orderCode);
  expect(mail.decoded).toContain(expectedText);
}

test('full USD & JPY purchase flows reconcile page, PDF, email, and DB totals', async ({ page }) => {
  test.setTimeout(120_000);
  const { pool, db } = await openPayDb();
  try {
    await runHappyPurchaseFlow(page, pool, db, 'USD');
    await runHappyPurchaseFlow(page, pool, db, 'JPY');
  } finally {
    await pool.end();
  }
});

test('keyboard-only purchase completes checkout, simulator, and reaches tickets', async ({ page }) => {
  const { pool, db } = await openPayDb();
  try {
    const user = await createVerifiedUserViaAuth(page, pool, { locale: 'en', prefix: 'kbd' });
    const raceDay = await findOpenRaceDay(pool, 'USD');
    const held = await holdSeatsForUser(db, user.id, raceDay.raceDayId, [raceDay.seatIds[1]!], 'en');

    await page.goto(`/checkout/${held.orderCode}`);
    const payButton = page.getByTestId('checkout-pay-button');
    let focusedPay = false;
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press('Tab');
      if (await payButton.evaluate((el) => el === document.activeElement)) {
        focusedPay = true;
        break;
      }
    }
    expect(focusedPay).toBe(true);
    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(/\/pay\/simulator\//, { timeout: 20_000 });
    const approveBtn = page.locator('button[name="outcome"][value="succeeded"]');
    let focusedApprove = false;
    for (let i = 0; i < 30; i += 1) {
      await page.keyboard.press('Tab');
      if (await approveBtn.evaluate((el) => el === document.activeElement)) {
        focusedApprove = true;
        break;
      }
    }
    expect(focusedApprove).toBe(true);
    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(new RegExp(`/orders/${held.orderCode}\\?returning=1`), { timeout: 20_000 });
    await expect(page.locator('#order-tickets-heading')).toBeVisible({ timeout: 15_000 });
  } finally {
    await pool.end();
  }
});

test('JavaScript-disabled purchase succeeds and shows tickets after reload', async ({ browser }) => {
  const { pool, db } = await openPayDb();
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  try {
    const user = await createVerifiedUserViaAuth(page, pool, { locale: 'en', prefix: 'nojs' });
    const raceDay = await findOpenRaceDay(pool, 'USD');
    const held = await holdSeatsForUser(db, user.id, raceDay.raceDayId, [raceDay.seatIds[2]!], 'en');

    await page.goto(`/checkout/${held.orderCode}`);
    await page.getByTestId('checkout-pay-button').click();
    await expect(page).toHaveURL(/\/pay\/simulator\//, { timeout: 20_000 });
    await page.locator('button[name="outcome"][value="succeeded"]').click();
    await expect(page).toHaveURL(new RegExp(`/orders/${held.orderCode}\\?returning=1`), { timeout: 20_000 });

    // Wait briefly for after() signed webhook delivery, then reload manually (no JS polling)
    await page.waitForTimeout(1_800);
    await page.reload();
    await expect(page.locator('#order-tickets-heading')).toBeVisible();
  } finally {
    await context.close();
    await pool.end();
  }
});

async function assertCrossUser404Parity(
  pageB: import('@playwright/test').Page,
  routePrefix: '/checkout' | '/orders' | '/pay/simulator',
  realToken: string,
  fakeToken: string,
): Promise<void> {
  const otherRes = await pageB.request.get(`${BASE_URL}${routePrefix}/${realToken}`);
  const missingRes = await pageB.request.get(`${BASE_URL}${routePrefix}/${fakeToken}`);
  expect(otherRes.status(), `${routePrefix} other`).toBe(404);
  expect(missingRes.status(), `${routePrefix} missing`).toBe(404);
  const visibleHtml = (html: string, tok: string) =>
    html
      .replace(/<script[\s\S]*?<\/script>/g, '')
      .replace(/<template[\s\S]*?<\/template>/g, '')
      .replace(/nonce="[^"]*"/g, '')
      .replace(/\?v=\d+/g, '')
      .replaceAll(tok, '__TOKEN__');
  expect(visibleHtml(await otherRes.text(), realToken)).toBe(
    visibleHtml(await missingRes.text(), fakeToken),
  );
}

test('auth redirect, cross-user 404 parity, locale switching, and noindex/no-store headers', async ({ browser }) => {
  const { pool, db } = await openPayDb();
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const ctxAnon = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  const pageAnon = await ctxAnon.newPage();
  try {
    const userA = await createVerifiedUserViaAuth(pageA, pool, { locale: 'en', prefix: 'owner' });
    await createVerifiedUserViaAuth(pageB, pool, { locale: 'en', prefix: 'other' });
    const raceDay = await findOpenRaceDay(pool, 'USD');
    const held = await holdSeatsForUser(db, userA.id, raceDay.raceDayId, [raceDay.seatIds[3]!], 'en');

    for (const path of [`/checkout/${held.orderCode}`, `/orders/${held.orderCode}`, '/tickets']) {
      const res = await pageAnon.request.get(`${BASE_URL}${path}`, { maxRedirects: 0 });
      expect(res.status(), path).toBe(307);
      expect(res.headers()['location']).toContain('/sign-in?next=');
      expect(res.headers()['cache-control']).toMatch(/no-store/i);
      expect(res.headers()['x-robots-tag']).toContain('noindex');
    }

    await assertCrossUser404Parity(pageB, '/checkout', held.orderCode, 'RRZZZZZZZZ');
    await assertCrossUser404Parity(pageB, '/orders', held.orderCode, 'RRZZZZZZZZ');

    await pageA.goto(`/checkout/${held.orderCode}`);
    await pageA.goto(`/ja/checkout/${held.orderCode}`);
    await expect(pageA.locator('h1')).toContainText('お支払い手続き');
    await pageA.goto(`/vi/checkout/${held.orderCode}`);
    await expect(pageA.locator('h1')).toContainText('Thanh toán');

    await pageA.getByTestId('checkout-pay-button').click();
    await expect(pageA).toHaveURL(/\/vi\/pay\/simulator\//, { timeout: 20_000 });
    const simPath = new URL(pageA.url()).pathname.replace(/^\/vi/, '');
    const simRef = simPath.split('/pay/simulator/')[1]!;
    await assertCrossUser404Parity(pageB, '/pay/simulator', simRef, 'sim_999999_RRZZZZZZZZ');

    await pageA.goto(`/ja${simPath}`);
    await expect(pageA.locator('h1')).toContainText('シミュレーション決済を完了');
    await pageA.goto(simPath);
    await expect(pageA.locator('h1')).toContainText('Complete simulated payment');
    await pageA.goto(`/ja/orders/${held.orderCode}`);
    await expect(pageA.locator('h1')).toContainText(`注文 ${held.orderCode}`);
    await pageA.goto(`/vi/orders/${held.orderCode}`);
    await expect(pageA.locator('h1')).toContainText(`Đơn hàng ${held.orderCode}`);
    await pageA.goto('/ja/tickets');
    await expect(pageA.locator('h1')).toContainText('マイチケット');
    await pageA.goto('/vi/tickets');
    await expect(pageA.locator('h1')).toContainText('Vé của tôi');
    await pageA.goto(`/vi/checkout/${held.orderCode}`);
    expect(await pageA.content()).toMatch(/<meta[^>]*name="robots"[^>]*noindex/i);
  } finally {
    await ctxA.close();
    await ctxB.close();
    await ctxAnon.close();
    await pool.end();
  }
});
