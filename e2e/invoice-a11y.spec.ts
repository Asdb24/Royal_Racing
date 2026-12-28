import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { signInvoiceVerifyToken } from '../src/modules/invoicing';
import {
  AXE_TAGS,
  createVerifiedUserViaAuth,
  ensureShotsDir,
  findOpenRaceDay,
  holdSeatsForUser,
  openPayDb,
} from './checkout-support';
import { SHOTS_DIR, SITE_URL, serverSecret } from './support/environment';

test.beforeAll(() => {
  ensureShotsDir();
});

async function extractPdfText(bytes: Buffer): Promise<string> {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0 });
  const doc = await task.promise;
  try {
    const out: string[] = [];
    for (let p = 1; p <= doc.numPages; p += 1) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      for (const item of tc.items) if ('str' in item) out.push(item.str);
    }
    return out.join(' ');
  } finally {
    await task.destroy();
  }
}

async function assertVerifyPageAndLocales(
  pageAnon: import('@playwright/test').Page,
  invNum: string,
  buyerEmail: string,
): Promise<void> {
  const token = signInvoiceVerifyToken(invNum, serverSecret('TICKET_SECRET'));
  const verifyRes = await pageAnon.goto(`${SITE_URL}/invoices/verify/${token}`);
  expect(verifyRes?.status()).toBe(200);
  const bodyText = await pageAnon.locator('main').innerText();
  expect(bodyText).toContain(invNum);
  expect(bodyText).not.toContain('Private Buyer Name');
  expect(bodyText).not.toContain(buyerEmail);
  await pageAnon.evaluate(() => window.scrollTo(0, 0));
  await pageAnon.screenshot({ path: `${SHOTS_DIR}/invoice-verify-en-1440.png`, fullPage: true });
  await pageAnon.setViewportSize({ width: 390, height: 844 });
  await pageAnon.evaluate(() => window.scrollTo(0, 0));
  await pageAnon.screenshot({ path: `${SHOTS_DIR}/invoice-verify-en-390.png`, fullPage: true });

  await pageAnon.goto(`${SITE_URL}/ja/invoices/verify/${token}`);
  await expect(pageAnon.locator('h1')).toContainText('請求書の確認');
  await pageAnon.goto(`${SITE_URL}/vi/invoices/verify/${token}`);
  await expect(pageAnon.locator('h1')).toContainText('Kiểm tra hoá đơn');

  const badTokenRes = await pageAnon.goto(`${SITE_URL}/invoices/verify/RRV1.INVALID.TOKEN`);
  expect(badTokenRes?.status()).toBe(404);
}

test('invoice PDF matches viewed language, isolates other users, and verify token hides PII', async ({ browser }) => {
  const { pool, db } = await openPayDb();
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const ctxAnon = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  const pageAnon = await ctxAnon.newPage();
  try {
    const buyer = await createVerifiedUserViaAuth(pageA, pool, { name: 'Private Buyer Name', locale: 'en', prefix: 'inv-a' });
    await createVerifiedUserViaAuth(pageB, pool, { locale: 'en', prefix: 'inv-b' });
    const raceDay = await findOpenRaceDay(pool, 'JPY', 20);
    const held = await holdSeatsForUser(db, buyer.id, raceDay.raceDayId, [raceDay.seatIds[0]!], 'en');
    await pageA.goto(`/checkout/${held.orderCode}`);
    await pageA.getByTestId('checkout-pay-button').click();
    await pageA.locator('button[name="outcome"][value="succeeded"]').click();
    await expect(pageA.locator('#order-tickets-heading')).toBeVisible({ timeout: 15_000 });

    const invNum = (await pool.query<{ number: string }>('SELECT number FROM invoices WHERE order_id = $1 AND kind = $2', [held.orderId, 'invoice'])).rows[0]!.number;
    const pdfJa = await pageA.request.get(`${SITE_URL}/api/invoices/${invNum}?locale=ja`);
    expect(pdfJa.status()).toBe(200);
    expect(await extractPdfText(await pdfJa.body())).toContain('請求書');
    const pdfVi = await pageA.request.get(`${SITE_URL}/api/invoices/${invNum}?locale=vi`);
    expect(pdfVi.status()).toBe(200);
    expect(await extractPdfText(await pdfVi.body())).toContain('Hoá đơn');
    expect((await pageA.request.get(`${SITE_URL}/api/invoices/${invNum}?locale=fr`)).status()).toBe(400);
    expect((await pageB.request.get(`${SITE_URL}/api/invoices/${invNum}?locale=en`)).status()).toBe(404);

    await assertVerifyPageAndLocales(pageAnon, invNum, buyer.email);
  } finally {
    await ctxA.close();
    await ctxB.close();
    await ctxAnon.close();
    await pool.end();
  }
});

async function runAxeMatrix(page: import('@playwright/test').Page, routes: readonly string[]): Promise<void> {
  for (const locale of ['en', 'ja', 'vi'] as const) {
    const prefix = locale === 'en' ? '' : `/${locale}`;
    for (const width of [390, 1440] as const) {
      await page.setViewportSize({ width, height: 844 });
      for (const mode of ['normal', 'high'] as const) {
        for (const route of routes) {
          await page.goto(`${prefix}${route}`);
          await page.evaluate((m) => {
            if (m === 'high') document.documentElement.dataset.contrast = 'high';
            else delete document.documentElement.dataset.contrast;
          }, mode);
          const result = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
          expect(result.violations, `axe violations on ${prefix}${route} ${width}px ${mode}`).toEqual([]);
        }
      }
    }
  }
}

test('axe AAA clean across 3 locales x 390/1440 x normal/high contrast and zero overflow at 320px/Largest', async ({ page }) => {
  test.setTimeout(180_000);
  const { pool, db } = await openPayDb();
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  try {
    const user = await createVerifiedUserViaAuth(page, pool, { locale: 'en', prefix: 'axe' });
    const raceDay = await findOpenRaceDay(pool, 'USD', 20);
    const heldPaid = await holdSeatsForUser(db, user.id, raceDay.raceDayId, [raceDay.seatIds[0]!], 'en');
    await page.goto(`/checkout/${heldPaid.orderCode}`);
    await page.getByTestId('checkout-pay-button').click();
    await page.locator('button[name="outcome"][value="succeeded"]').click();
    await expect(page.locator('#order-tickets-heading')).toBeVisible({ timeout: 15_000 });
    const invRow = await pool.query<{ number: string }>('SELECT number FROM invoices WHERE order_id = $1 AND kind = $2', [heldPaid.orderId, 'invoice']);
    const token = signInvoiceVerifyToken(invRow.rows[0]!.number, serverSecret('TICKET_SECRET'));
    const heldPending = await holdSeatsForUser(db, user.id, raceDay.raceDayId, [raceDay.seatIds[1]!], 'en');
    await page.goto(`/checkout/${heldPending.orderCode}`);
    await page.getByTestId('checkout-pay-button').click();
    await expect(page).toHaveURL(/\/pay\/simulator\//, { timeout: 20_000 });
    const simRoute = new URL(page.url()).pathname;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: `${SHOTS_DIR}/simulator-en-390.png`, fullPage: true });

    const routes = [
      `/checkout/${heldPending.orderCode}`,
      simRoute,
      `/orders/${heldPaid.orderCode}`,
      '/tickets',
      `/invoices/verify/${token}`,
    ] as const;

    await runAxeMatrix(page, routes);
    await page.setViewportSize({ width: 320, height: 800 });
    for (const locale of ['en', 'ja', 'vi'] as const) {
      const prefix = locale === 'en' ? '' : `/${locale}`;
      for (const route of routes) {
        await page.goto(`${prefix}${route}`);
        await page.evaluate(() => {
          delete document.documentElement.dataset.contrast;
          document.documentElement.dataset.size = 'largest';
        });
        const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
        expect(fits, `no horizontal overflow at 320px Largest on ${prefix}${route}`).toBe(true);
      }
    }
    expect(consoleErrors, 'zero console errors').toEqual([]);
  } finally {
    await pool.end();
  }
});
