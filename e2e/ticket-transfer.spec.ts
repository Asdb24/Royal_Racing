import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type pg from 'pg';
import type { Db } from '../src/db/client';
import {
  createVerifiedUserViaAuth,
  findOpenRaceDay,
  holdSeatsForUser,
  openPayDb,
} from './checkout-support';
import { SITE_URL } from './support/environment';
import { readInviteToken } from './support/transfer-invite';

async function buyOneTicket(
  page: Page,
  pool: pg.Pool,
  db: Db,
  locale: 'en' | 'ja' | 'vi' = 'en',
  currency: 'USD' | 'JPY' = 'USD',
) {
  const prefix = locale === 'en' ? '' : `/${locale}`;
  const user = await createVerifiedUserViaAuth(page, pool, { locale, prefix: `tr-${locale}` });
  const raceDay = await findOpenRaceDay(pool, currency, 20);
  const held = await holdSeatsForUser(db, user.id, raceDay.raceDayId, [raceDay.seatIds[0]!], locale);
  await page.goto(`${prefix}/checkout/${held.orderCode}`);
  await page.getByTestId('checkout-pay-button').click();
  await expect(page).toHaveURL(/\/pay\/simulator\//, { timeout: 20_000 });
  await page.locator('button[name="outcome"][value="succeeded"]').click();
  await expect(page.locator('#order-tickets-heading')).toBeVisible({ timeout: 20_000 });
  const row = await pool.query<{ id: number; code: string }>(
    'SELECT id, code FROM tickets WHERE order_id = $1 LIMIT 1',
    [held.orderId],
  );
  return {
    user,
    raceDay,
    orderCode: held.orderCode,
    orderId: held.orderId,
    ticketId: Number(row.rows[0]!.id),
    ticketCode: row.rows[0]!.code,
  };
}

async function runSenderSendAndPendingChecks(
  senderPage: Page,
  adminPage: Page,
  bought: Awaited<ReturnType<typeof buyOneTicket>>,
  recipientEmail: string,
): Promise<string> {
  await senderPage.goto('/tickets');
  const card = senderPage.locator(`[data-ticket-code="${bought.ticketCode}"]`);
  await card.getByRole('link', { name: 'Send this ticket' }).click();
  const dialog = card.getByRole('dialog', { name: 'Send this ticket' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Recipient email').fill('not-an-email');
  await dialog.getByRole('button', { name: 'Send invite' }).click();
  await expect(dialog.locator('[data-rr-form-error-summary]')).toBeFocused();
  await expect(dialog.getByLabel('Recipient email')).toHaveValue('not-an-email');

  await dialog.getByLabel('Recipient email').fill(recipientEmail);
  await dialog.getByRole('button', { name: 'Send invite' }).click();
  await expect(card).toContainText('Pending transfer');
  await expect(card.locator('img')).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Take it back' })).toBeVisible();

  await senderPage.goto(`/orders/${bought.orderCode}`);
  const orderTickets = senderPage.locator('#order-tickets-heading').locator('..');
  await expect(orderTickets).toContainText('Sent to');
  await expect(orderTickets).toContainText('Take it back');
  await expect(orderTickets.locator('img')).toHaveCount(0);

  await adminPage.goto(`/gate?day=${bought.raceDay.slug}&gate=Main+Gate`);
  await adminPage.locator('#gate-ticket-code').fill(bought.ticketCode);
  await adminPage.getByRole('button', { name: 'Check ticket' }).click();
  await expect(adminPage.getByRole('dialog')).toContainText('take back the invite');
  await adminPage.getByRole('button', { name: 'Scan next ticket' }).click();
  return readInviteToken(recipientEmail);
}

async function runRecipientAcceptAndReturnChecks(
  senderPage: Page,
  recipientPage: Page,
  adminPage: Page,
  bought: Awaited<ReturnType<typeof buyOneTicket>>,
  recipientName: string,
  token2: string,
): Promise<void> {
  await recipientPage.goto(`/tickets/transfer/${token2}`);
  await expect(recipientPage).not.toHaveTitle(new RegExp(token2));
  await recipientPage.getByRole('button', { name: 'Accept ticket' }).click();
  await expect(recipientPage).toHaveURL(/\/tickets\?transfer=accepted/);
  await expect(recipientPage.locator('main')).toContainText(`Received from ${bought.user.name}`);
  await expect(recipientPage.locator('main')).not.toContainText('Price paid');
  await expect(recipientPage.locator('main')).not.toContainText('Order details');
  await expect(recipientPage.locator('main img')).toBeVisible();

  await recipientPage.goto(`/tickets/transfer/${token2}`);
  await expect(recipientPage.locator('main')).toContainText('already been accepted');

  await senderPage.goto('/tickets');
  await expect(senderPage.locator('main')).toContainText('Sent tickets');
  await expect(senderPage.locator('main')).not.toContainText('No tickets yet');
  await expect(senderPage.locator('main img')).toHaveCount(0);
  await senderPage.goto(`/orders/${bought.orderCode}`);
  await expect(senderPage.locator('main')).toContainText('Sent to');
  await expect(senderPage.locator('main img')).toHaveCount(0);

  await adminPage.goto(`/admin/orders/${bought.orderCode}`);
  await expect(adminPage.locator('main')).toContainText(`Current holder: ${recipientName}`);
  await expect(adminPage.locator('main')).toContainText('Transferred');

  await recipientPage.goto('/tickets');
  await recipientPage.getByRole('link', { name: 'Return to sender' }).click();
  const retDlg = recipientPage.getByRole('dialog');
  await expect(retDlg).toBeVisible();
  await retDlg.getByRole('button', { name: 'Return this ticket' }).click();
  await expect(recipientPage.locator('main')).toContainText('No tickets yet');
}

async function runTakeBackAndResend(
  senderPage: Page,
  recipientPage: Page,
  ticketCode: string,
  recipientEmail: string,
  token1: string,
): Promise<string> {
  await senderPage.goto('/tickets');
  await senderPage.locator(`[data-ticket-code="${ticketCode}"]`).getByRole('button', { name: 'Take it back' }).click();
  await expect(senderPage.locator(`[data-ticket-code="${ticketCode}"] img`)).toBeVisible();
  await recipientPage.goto(`/tickets/transfer/${token1}`);
  await expect(recipientPage.locator('main')).toContainText('The sender took this invite back');

  await senderPage.locator(`[data-ticket-code="${ticketCode}"]`).getByRole('link', { name: 'Send this ticket' }).click();
  const dlg2 = senderPage.getByRole('dialog', { name: 'Send this ticket' });
  await dlg2.getByLabel('Recipient email').fill(recipientEmail);
  await dlg2.getByRole('button', { name: 'Send invite' }).click();
  await expect(senderPage.locator(`[data-ticket-code="${ticketCode}"]`)).toContainText('Pending transfer');
  return readInviteToken(recipientEmail, [token1]);
}

test('full transfer lifecycle: send, pending order and gate check, take back, accept, admin view, return', async ({ browser }) => {
  test.setTimeout(120_000);
  const { pool, db } = await openPayDb();
  const contexts: BrowserContext[] = [];
  let gateDayId: number | undefined;
  let initialGateOpen: boolean | undefined;
  try {
    const senderCtx = await browser.newContext();
    contexts.push(senderCtx);
    const recipientCtx = await browser.newContext();
    contexts.push(recipientCtx);
    const wrongCtx = await browser.newContext();
    contexts.push(wrongCtx);
    const adminCtx = await browser.newContext();
    contexts.push(adminCtx);
    const senderPage = await senderCtx.newPage();
    const recipientPage = await recipientCtx.newPage();
    const wrongPage = await wrongCtx.newPage();
    const adminPage = await adminCtx.newPage();

    const bought = await buyOneTicket(senderPage, pool, db, 'en', 'USD');
    const recipient = await createVerifiedUserViaAuth(recipientPage, pool, { prefix: 'tr-recv' });
    await createVerifiedUserViaAuth(wrongPage, pool, { prefix: 'tr-wrong' });
    const admin = await createVerifiedUserViaAuth(adminPage, pool, { prefix: 'tr-admin' });
    await pool.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [admin.id]);
    gateDayId = bought.raceDay.raceDayId;
    const gateRow = await pool.query<{ gate_open: boolean }>('SELECT gate_open FROM race_days WHERE id = $1', [gateDayId]);
    initialGateOpen = gateRow.rows[0]?.gate_open;
    await pool.query(`UPDATE race_days SET gate_open = true WHERE id = $1`, [gateDayId]);

    const token1 = await runSenderSendAndPendingChecks(senderPage, adminPage, bought, recipient.email);
    const token2 = await runTakeBackAndResend(senderPage, recipientPage, bought.ticketCode, recipient.email, token1);

    const anonCtx = await browser.newContext();
    contexts.push(anonCtx);
    const anonPage = await anonCtx.newPage();
    await anonPage.goto(`/tickets/transfer/${token2}`);
    await expect(anonPage.locator('main')).toContainText('Sign in to accept');

    await wrongPage.goto(`/tickets/transfer/${token2}`);
    await expect(wrongPage.locator('main')).toContainText('Wrong account signed in');

    await runRecipientAcceptAndReturnChecks(senderPage, recipientPage, adminPage, bought, recipient.name, token2);
  } finally {
    try {
      if (gateDayId !== undefined && initialGateOpen !== undefined) {
        await pool.query('UPDATE race_days SET gate_open = $1 WHERE id = $2', [initialGateOpen, gateDayId]);
      }
    } finally {
      try {
        await Promise.allSettled(contexts.map((ctx) => ctx.close()));
      } finally {
        await pool.end();
      }
    }
  }
});

async function runNoJsSendAndRecall(
  sPage: Page,
  rPage: Page,
  bought: Awaited<ReturnType<typeof buyOneTicket>>,
  recipientEmail: string,
): Promise<string[]> {
  await sPage.goto('/tickets');
  await sPage.locator(`[data-ticket-code="${bought.ticketCode}"]`).getByRole('link', { name: 'Send this ticket' }).click();
  await expect(sPage).toHaveURL(new RegExp(`/tickets/${bought.ticketCode}/transfer`));

  await sPage.getByLabel('Recipient email').fill('bad-address');
  await sPage.getByRole('button', { name: 'Send invite' }).click();
  await expect(sPage.locator('[data-rr-form-error-summary]')).toBeVisible();
  await expect(sPage.getByLabel('Recipient email')).toHaveValue('bad-address');

  await sPage.getByLabel('Recipient email').fill(recipientEmail);
  await sPage.getByRole('button', { name: 'Send invite' }).click();
  await expect(sPage).toHaveURL(/\/tickets\?transfer=sent/);
  const token1 = await readInviteToken(recipientEmail);

  const res = await rPage.goto(`${SITE_URL}/tickets/transfer/${token1}`);
  expect(res?.headers()['referrer-policy']).toBe('same-origin');
  await rPage.getByRole('button', { name: 'Decline' }).click();
  await expect(rPage.locator('main')).toContainText('This invite was declined');

  await sPage.goto(`/tickets/${bought.ticketCode}/transfer`);
  await sPage.getByLabel('Recipient email').fill(recipientEmail);
  await sPage.getByRole('button', { name: 'Send invite' }).click();
  await expect(sPage).toHaveURL(/\/tickets\?transfer=sent/);
  const token2 = await readInviteToken(recipientEmail, [token1]);
  await sPage.getByRole('button', { name: 'Take it back' }).click();
  await expect(sPage).toHaveURL(/\/tickets\?transfer=recalled/);
  await expect(sPage.locator(`[data-ticket-code="${bought.ticketCode}"] img`)).toBeVisible();
  return [token1, token2];
}

test('no-JS transfer flow: invalid email keeps value, send, take back, decline, accept, and return', async ({ browser }) => {
  test.setTimeout(90_000);
  const { pool, db } = await openPayDb();
  const contexts: BrowserContext[] = [];
  try {
    const setupCtx = await browser.newContext();
    contexts.push(setupCtx);
    const recvSetupCtx = await browser.newContext();
    contexts.push(recvSetupCtx);
    const setupPage = await setupCtx.newPage();
    const recvSetupPage = await recvSetupCtx.newPage();

    const bought = await buyOneTicket(setupPage, pool, db, 'en', 'USD');
    const recipient = await createVerifiedUserViaAuth(recvSetupPage, pool, { prefix: 'tr-nojs-r' });
    const senderNoJs = await browser.newContext({
      javaScriptEnabled: false,
      storageState: await setupCtx.storageState(),
    });
    contexts.push(senderNoJs);
    const recvNoJs = await browser.newContext({
      javaScriptEnabled: false,
      storageState: await recvSetupCtx.storageState(),
    });
    contexts.push(recvNoJs);
    const sPage = await senderNoJs.newPage();
    const rPage = await recvNoJs.newPage();

    const seen = await runNoJsSendAndRecall(sPage, rPage, bought, recipient.email);

    await sPage.goto(`/tickets/${bought.ticketCode}/transfer`);
    await sPage.getByLabel('Recipient email').fill(recipient.email);
    await sPage.getByRole('button', { name: 'Send invite' }).click();
    await expect(sPage).toHaveURL(/\/tickets\?transfer=sent/);
    const token3 = await readInviteToken(recipient.email, seen);
    await rPage.goto(`${SITE_URL}/tickets/transfer/${token3}`);
    await rPage.getByRole('button', { name: 'Accept ticket' }).click();
    await expect(rPage).toHaveURL(/\/tickets\?transfer=accepted/);
    await rPage.getByRole('link', { name: 'Return to sender' }).click();
    await rPage.getByRole('button', { name: 'Return this ticket' }).click();
    await expect(rPage).toHaveURL(/\/tickets\?transfer=returned/);
  } finally {
    try {
      await Promise.allSettled(contexts.map((ctx) => ctx.close()));
    } finally {
      await pool.end();
    }
  }
});
