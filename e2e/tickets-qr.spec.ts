import { expect, test } from '@playwright/test';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import QRCode from 'qrcode';
import { readTicket, signTicket } from '../src/modules/tickets';
import {
  createVerifiedUserViaAuth,
  ensureShotsDir,
  findOpenRaceDay,
  holdSeatsForUser,
  openPayDb,
} from './checkout-support';
import { SHOTS_DIR, SITE_URL, serverSecret } from './support/environment';
import { decodeQrFromPngBuffer } from './qr-decode';

test.beforeAll(() => {
  ensureShotsDir();
});

async function buyOneTicket(
  page: import('@playwright/test').Page,
  pool: import('pg').Pool,
  db: import('../src/db/client').Db,
  locale: 'en' | 'ja' | 'vi',
  currency: 'USD' | 'JPY',
  minDaysAhead = 14,
) {
  const prefix = locale === 'en' ? '' : `/${locale}`;
  const user = await createVerifiedUserViaAuth(page, pool, { locale, prefix: `tix-${locale}` });
  const raceDay = await findOpenRaceDay(pool, currency, minDaysAhead);
  const held = await holdSeatsForUser(db, user.id, raceDay.raceDayId, [raceDay.seatIds[0]!], locale);
  await page.goto(`${prefix}/checkout/${held.orderCode}`);
  await page.getByTestId('checkout-pay-button').click();
  await expect(page).toHaveURL(/\/pay\/simulator\//, { timeout: 20_000 });
  await page.locator('button[name="outcome"][value="succeeded"]').click();
  await expect(page.locator('#order-tickets-heading')).toBeVisible({ timeout: 20_000 });
  const tRow = await pool.query<{ code: string }>(
    'SELECT code FROM tickets WHERE order_id = $1 LIMIT 1',
    [held.orderId],
  );
  return { user, raceDay, held, ticketCode: tRow.rows[0]!.code, prefix };
}

test('pixel QR decoder verifies L/M/Q/H and URL QR codes', async () => {
  const secret = serverSecret('TICKET_SECRET');
  const payload = signTicket({ code: 'TABCD2345678', qrVersion: 1 }, secret);
  for (const ec of ['L', 'M', 'Q', 'H'] as const) {
    const buf = await QRCode.toBuffer(payload, { errorCorrectionLevel: ec, margin: 4, width: 240 });
    const decoded = decodeQrFromPngBuffer(buf);
    expect(decoded?.text, ec).toBe(payload);
    expect(readTicket(decoded!.text, secret)).toEqual({ code: 'TABCD2345678', qrVersion: 1 });
  }
});

test('tickets page decodes QR at 390px and A4 print, downloads .ics, works offline, and links from account', async ({ page, context }) => {
  const { pool, db } = await openPayDb();
  try {
    const secret = serverSecret('TICKET_SECRET');
    const bought = await buyOneTicket(page, pool, db, 'vi', 'JPY', 20);

    // Account page link to My tickets
    await page.goto('/vi/account');
    await page.getByRole('link', { name: 'Vé của tôi' }).first().click();
    await expect(page).toHaveURL('/vi/tickets');

    // 390px mobile view + QR screenshot decode
    await page.setViewportSize({ width: 390, height: 844 });
    const card = page.locator(`[data-ticket-code="${bought.ticketCode}"]`);
    await expect(card).toBeVisible();
    await page.screenshot({ path: `${SHOTS_DIR}/tickets-vi-390.png`, fullPage: true });

    const qrImg = card.locator('img').first();
    const qrBuf390 = await qrImg.screenshot();
    const decoded390 = decodeQrFromPngBuffer(qrBuf390);
    expect(decoded390, '390px QR must decode').not.toBeNull();
    expect(readTicket(decoded390!.text, secret)).toEqual({ code: bought.ticketCode, qrVersion: 1 });

    // Calendar .ics download
    const icsRes = await page.request.get(`${SITE_URL}/api/tickets/${bought.ticketCode}/calendar?locale=vi`);
    expect(icsRes.status()).toBe(200);
    const icsText = await icsRes.text();
    expect(icsText).toContain('BEGIN:VCALENDAR');
    expect(icsText).toContain('DTSTART:');

    // A4 print view + QR decode + PDF export check
    await page.emulateMedia({ media: 'print' });
    await page.setViewportSize({ width: 794, height: 1123 });
    const qrBufPrint = await qrImg.screenshot();
    const decodedPrint = decodeQrFromPngBuffer(qrBufPrint);
    expect(decodedPrint, 'A4 print QR must decode').not.toBeNull();
    expect(readTicket(decodedPrint!.text, secret)).toEqual({ code: bought.ticketCode, qrVersion: 1 });
    await page.screenshot({ path: `${SHOTS_DIR}/tickets-print-a4.png`, fullPage: true });

    const printPdf = await page.pdf({ format: 'A4', printBackground: true });
    const pdfTask = pdfjs.getDocument({ data: new Uint8Array(printPdf), useSystemFonts: false, verbosity: 0 });
    const pdfDoc = await pdfTask.promise;
    const pdfPage = await pdfDoc.getPage(1);
    const tc = await pdfPage.getTextContent();
    const pdfText = tc.items.map((i) => ('str' in i ? i.str : '')).join(' ');
    await pdfTask.destroy();
    expect(pdfText).toContain(bought.ticketCode);

    // Offline viewing keeps open ticket & QR visible
    await page.emulateMedia({ media: 'screen' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(page.locator('main')).toContainText('mất mạng');
    await expect(qrImg).toBeVisible();
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
  } finally {
    await pool.end();
  }
});

test('cancel dialog shows exact refund, handles AMOUNT_CHANGED, fades QR, and caps refunds', async ({ page }) => {
  const { pool, db } = await openPayDb();
  try {
    const bought = await buyOneTicket(page, pool, db, 'en', 'USD', 20);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/tickets');

    const card = page.locator(`[data-ticket-code="${bought.ticketCode}"]`);
    await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
    await card.getByRole('link', { name: 'Cancel ticket' }).click();
    const dialog = card.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await page.screenshot({ path: `${SHOTS_DIR}/tickets-cancel-dialog-en-1440.png` });

    // Shift race day into 50% window (5 days ahead) while dialog is open -> triggers AMOUNT_CHANGED
    const origRow = await pool.query<{ first_race_at: Date }>(
      'SELECT first_race_at FROM race_days WHERE id = $1',
      [bought.raceDay.raceDayId],
    );
    const origFirstRace = origRow.rows[0]!.first_race_at;
    try {
      await pool.query(
        `UPDATE race_days SET first_race_at = now() + interval '5 days' WHERE id = $1`,
        [bought.raceDay.raceDayId],
      );
      await dialog.locator('form button[type="submit"]').click();
      await expect(dialog.locator('[role="alert"]')).toContainText('Refund amount updated');
      await expect(dialog).toContainText('50%');

      // Confirm new 50% refund amount
      await dialog.locator('form button[type="submit"]').click();
      await expect(card).toHaveAttribute('data-ticket-status', 'cancelled');
      await expect(card.locator('img')).toHaveCount(0);
      await expect(card).toContainText('Cancelled');
      await page.screenshot({ path: `${SHOTS_DIR}/tickets-cancelled-en-1440.png`, fullPage: true });
    } finally {
      await pool.query('UPDATE race_days SET first_race_at = $2 WHERE id = $1', [
        bought.raceDay.raceDayId,
        origFirstRace,
      ]);
    }

    const totals = await pool.query<{ paid: string; refunded: string }>(
      `SELECT COALESCE((SELECT sum(amount_minor) FROM payments WHERE order_id = $1 AND status = 'succeeded'), 0)::text AS paid,
              COALESCE((SELECT sum(amount_minor) FROM refunds WHERE order_id = $1), 0)::text AS refunded`,
      [bought.held.orderId],
    );
    expect(Number(totals.rows[0]!.refunded)).toBeGreaterThan(0);
    expect(Number(totals.rows[0]!.refunded)).toBeLessThanOrEqual(Number(totals.rows[0]!.paid));
  } finally {
    await pool.end();
  }
});

test('holding a key on Cancel ticket only opens the question', async ({ page }) => {
  const { pool, db } = await openPayDb();
  try {
    const bought = await buyOneTicket(page, pool, db, 'en', 'USD', 20);
    await page.goto('/tickets');
    await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
    const card = page.locator(`[data-ticket-code="${bought.ticketCode}"]`);
    const trigger = card.getByRole('link', { name: 'Cancel ticket' });
    const dialog = card.getByRole('dialog');
    for (const key of ['Space', 'Enter']) {
      await trigger.focus();
      // Playwright marks every further press of a key that is still down as a repeat, as a held key does.
      for (let i = 0; i < 4; i += 1) await page.keyboard.down(key);
      await page.keyboard.up(key);
      await expect(dialog.getByRole('heading')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    }
    await page.reload();
    await expect(card).toHaveAttribute('data-ticket-status', 'valid');
    const refunds = await pool.query('SELECT 1 FROM refunds WHERE order_id = $1', [bought.held.orderId]);
    expect(refunds.rowCount).toBe(0);
  } finally {
    await pool.end();
  }
});

test('a ticket can be cancelled with scripts turned off', async ({ browser, page }) => {
  const { pool, db } = await openPayDb();
  try {
    const bought = await buyOneTicket(page, pool, db, 'en', 'USD', 20);
    const plain = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() });
    const plainPage = await plain.newPage();
    await plainPage.goto('/tickets');
    await plainPage.locator(`[data-ticket-code="${bought.ticketCode}"]`).getByRole('link', { name: 'Cancel ticket' }).click();
    await expect(plainPage.getByRole('heading', { level: 1 })).toContainText(bought.ticketCode);

    const confirm = plainPage.locator('main form button[type="submit"]');
    const { rows } = await pool.query<{ first_race_at: Date }>('SELECT first_race_at FROM race_days WHERE id = $1', [bought.raceDay.raceDayId]);
    try {
      await pool.query(`UPDATE race_days SET first_race_at = now() + interval '5 days' WHERE id = $1`, [bought.raceDay.raceDayId]);
      await confirm.click();
      await expect(plainPage.locator('main [role="alert"]')).toContainText('Refund amount updated');
      await expect(plainPage.locator('main')).toContainText('50%');
      await confirm.click();
    } finally {
      await pool.query('UPDATE race_days SET first_race_at = $2 WHERE id = $1', [bought.raceDay.raceDayId, rows[0]!.first_race_at]);
    }
    await expect(plainPage).toHaveURL(new RegExp(`/tickets\\?cancelled=${bought.ticketCode}$`));
    await expect(plainPage.locator(`[data-ticket-code="${bought.ticketCode}"]`)).toHaveAttribute('data-ticket-status', 'cancelled');
    const refund = await pool.query<{ amount_minor: number }>('SELECT amount_minor FROM refunds WHERE order_id = $1', [bought.held.orderId]);
    expect(refund.rows).toHaveLength(1);
    expect(refund.rows[0]!.amount_minor).toBeGreaterThan(0);
    await plain.close();
  } finally {
    await pool.end();
  }
});
