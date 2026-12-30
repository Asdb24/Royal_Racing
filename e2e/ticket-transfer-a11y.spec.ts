import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type pg from 'pg';
import type { Db } from '../src/db/client';
import {
  AXE_TAGS,
  createVerifiedUserViaAuth,
  findOpenRaceDay,
  holdSeatsForUser,
  openPayDb,
} from './checkout-support';
import { SITE_URL } from './support/environment';
import { readInviteToken } from './support/transfer-invite';

const SCREENSHOT_DIR = process.env.TRANSFER_SCREENSHOT_DIR || '';

/** Pictures for a person to look at, only when a folder is given. */
async function takePicture(page: Page, name: string): Promise<void> {
  if (SCREENSHOT_DIR) await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${name}.png`), fullPage: true });
}

async function prepareTransferFixtures(
  senderPage: Page,
  recipientPage: Page,
  pool: pg.Pool,
  db: Db,
) {
  const sender = await createVerifiedUserViaAuth(senderPage, pool, { prefix: 'ta-send' });
  const recipient = await createVerifiedUserViaAuth(recipientPage, pool, { prefix: 'ta-recv' });
  const raceDay = await findOpenRaceDay(pool, 'USD', 20);
  const held = await holdSeatsForUser(db, sender.id, raceDay.raceDayId, [raceDay.seatIds[0]!, raceDay.seatIds[1]!], 'en');
  await senderPage.goto(`/checkout/${held.orderCode}`);
  await senderPage.getByTestId('checkout-pay-button').click();
  await expect(senderPage).toHaveURL(/\/pay\/simulator\//, { timeout: 20_000 });
  await senderPage.locator('button[name="outcome"][value="succeeded"]').click();
  await expect(senderPage.locator('#order-tickets-heading')).toBeVisible({ timeout: 20_000 });
  const tRows = await pool.query<{ id: number; code: string }>(
    'SELECT id, code FROM tickets WHERE order_id = $1 ORDER BY id ASC',
    [held.orderId],
  );
  const ticketA = tRows.rows[0]!;
  const ticketB = tRows.rows[1]!;

  // Send ticketA to recipient so invite page and pending state are both live
  await senderPage.goto(`/tickets/${ticketA.code}/transfer`);
  await senderPage.getByLabel('Recipient email').fill(recipient.email);
  await senderPage.getByRole('button', { name: 'Send invite' }).click();
  await expect(senderPage).toHaveURL(/\/tickets\?transfer=sent/);

  const token = await readInviteToken(recipient.email);
  return { sender, recipient, orderCode: held.orderCode, ticketA, ticketB, token };
}

test('transfer pages pass WCAG 2.2 AAA axe across 3 locales x 390/1440 x normal/high contrast', async ({ browser }) => {
  test.setTimeout(180_000);
  const { pool, db } = await openPayDb();
  const senderCtx = await browser.newContext();
  const recipientCtx = await browser.newContext();
  const senderPage = await senderCtx.newPage();
  const recipientPage = await recipientCtx.newPage();
  try {
    const fx = await prepareTransferFixtures(senderPage, recipientPage, pool, db);
    const senderRoutes = [
      '/tickets',
      `/tickets/${fx.ticketB.code}/transfer`,
      `/orders/${fx.orderCode}`,
    ] as const;

    for (const locale of ['en', 'ja', 'vi'] as const) {
      const prefix = locale === 'en' ? '' : `/${locale}`;
      for (const width of [390, 1440] as const) {
        await senderPage.setViewportSize({ width, height: 844 });
        await recipientPage.setViewportSize({ width, height: 844 });
        for (const mode of ['normal', 'high'] as const) {
          for (const route of senderRoutes) {
            await senderPage.goto(`${prefix}${route}`);
            await senderPage.evaluate((m) => {
              if (m === 'high') document.documentElement.dataset.contrast = 'high';
              else delete document.documentElement.dataset.contrast;
            }, mode);
            const result = await new AxeBuilder({ page: senderPage }).withTags([...AXE_TAGS]).analyze();
            expect(result.violations, `axe ${prefix}${route} ${width} ${mode}`).toEqual([]);
            if (mode === 'normal') await takePicture(senderPage, `${locale}-${width}-${senderRoutes.indexOf(route)}`);
          }
          await recipientPage.goto(`${prefix}/tickets/transfer/${fx.token}`);
          await recipientPage.evaluate((m) => {
            if (m === 'high') document.documentElement.dataset.contrast = 'high';
            else delete document.documentElement.dataset.contrast;
          }, mode);
          const invResult = await new AxeBuilder({ page: recipientPage }).withTags([...AXE_TAGS]).analyze();
          expect(invResult.violations, `axe invite ${prefix} ${width} ${mode}`).toEqual([]);
          if (mode === 'normal') await takePicture(recipientPage, `${locale}-${width}-invite`);
        }
      }
    }
  } finally {
    await Promise.all([senderCtx.close(), recipientCtx.close(), pool.end()]);
  }
});

test('invite page never leaks token in title, referrer, or external requests, and reflows at 320px', async ({ browser }) => {
  test.setTimeout(90_000);
  const { pool, db } = await openPayDb();
  const senderCtx = await browser.newContext();
  const recipientCtx = await browser.newContext();
  const senderPage = await senderCtx.newPage();
  const recipientPage = await recipientCtx.newPage();
  const externalUrls: string[] = [];
  const siteOrigin = new URL(SITE_URL).origin;
  recipientPage.on('request', (req) => {
    const url = req.url();
    if (!url.startsWith(siteOrigin) && !url.startsWith('data:')) {
      externalUrls.push(url);
    }
  });
  try {
    const fx = await prepareTransferFixtures(senderPage, recipientPage, pool, db);
    const res = await recipientPage.goto(`/tickets/transfer/${fx.token}`);
    expect(res?.headers()['referrer-policy']).toBe('same-origin');
    expect(await recipientPage.title()).not.toContain(fx.token);
    expect(externalUrls).toEqual([]);

    // 320px reflow with largest text size
    await recipientPage.setViewportSize({ width: 320, height: 800 });
    await recipientPage.evaluate(() => {
      document.documentElement.dataset.size = 'largest';
    });
    const overflows = await recipientPage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(overflows).toBe(false);

    // Hit targets >= 44px on invite page controls
    const boxes = await recipientPage.locator('main button, main a[href]').evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { text: el.textContent?.trim() ?? '', h: r.height, w: r.width };
      }),
    );
    for (const box of boxes) {
      expect(box.h, `height of ${box.text}`).toBeGreaterThanOrEqual(44);
    }

    // Keyboard-only Escape & Enter on Send dialog
    await senderPage.goto('/tickets');
    const trigger = senderPage.locator(`[data-ticket-code="${fx.ticketB.code}"]`).getByRole('link', { name: 'Send this ticket' });
    await trigger.focus();
    await senderPage.keyboard.press('Enter');
    const dialog = senderPage.getByRole('dialog', { name: 'Send this ticket' });
    await expect(dialog).toBeVisible();
    await takePicture(senderPage, 'dialog');
    await senderPage.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  } finally {
    await Promise.all([senderCtx.close(), recipientCtx.close(), pool.end()]);
  }
});
