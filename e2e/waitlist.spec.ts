import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { grantAdminCli, randomAccount, signUpVerifyAndSignIn } from './admin-helpers';
import { createVerifiedSession, randomCreds, withDb } from './seats-fixture';
import { SITE_URL, serverSecret } from './support/environment';
import { extractActionUrl, waitForMail } from './support/mailbox';
import { insertWaitlistEntry, resetWaitlistDay, sellOutStand, WAITLIST_STAND } from './support/waitlist-fixture';

const LIFECYCLE_DAY = 'tokyo-2027-11-06';
const FORMS_DAY = 'tokyo-2027-11-07';
const QUEUE_DAY = 'tokyo-2027-11-13';
const DAYS = [LIFECYCLE_DAY, FORMS_DAY, QUEUE_DAY];

async function runInternalJobs(request: APIRequestContext): Promise<void> {
  const res = await request.post(`${SITE_URL}/api/internal/jobs`, {
    headers: { Authorization: `Bearer ${serverSecret('JOBS_SECRET')}` },
  });
  expect(res.ok(), `POST /api/internal/jobs returned ${res.status()}`).toBe(true);
}

/** One run takes only so many jobs, and other tests queue theirs too, so it runs until the mail is out. */
async function readWaitlistOfferUrl(request: APIRequestContext, recipientEmail: string): Promise<string> {
  let offerUrl = '';
  await expect(async () => {
    await runInternalJobs(request);
    offerUrl = extractActionUrl(await waitForMail(recipientEmail, '/account/waitlist', 1_000), '/account/waitlist');
  }).toPass({ timeout: 60_000 });
  return offerUrl;
}

async function waitReady(page: Page): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
}

test.describe.configure({ mode: 'serial' });
for (const hook of [test.beforeAll, test.afterAll]) {
  hook(async () => {
    for (const slug of DAYS) await resetWaitlistDay(slug);
  });
}

test('full waiting list lifecycle: join, queue position, offer mail, waitlist_held seat map, claim, admin view', async ({ browser, request }) => {
  test.setTimeout(120_000);
  const { dayId, standId, seatIds } = await sellOutStand(LIFECYCLE_DAY);

  const waiterCreds = randomCreds('wlwait');
  const waiterCtx = await browser.newContext();
  await createVerifiedSession(waiterCtx, waiterCreds);
  const waiterPage = await waiterCtx.newPage();

  await waiterPage.goto(`/race-days/${LIFECYCLE_DAY}?stand=${WAITLIST_STAND}`);
  await waitReady(waiterPage);
  await expect(waiterPage.getByTestId('waitlist-stand-panel')).toContainText('We will email you if seats become free');
  await waiterPage.locator('#waitlist-quantity').selectOption('1');
  await waiterPage.getByRole('button', { name: 'Join the waiting list' }).click();
  await expect(waiterPage.getByTestId('waitlist-active-block')).toContainText('Position #1');

  await waiterPage.getByRole('button', { name: 'Leave waiting list' }).click();
  await expect(waiterPage.locator('#waitlist-quantity')).toBeVisible();
  await waiterPage.locator('#waitlist-quantity').selectOption('1');
  await waiterPage.getByRole('button', { name: 'Join the waiting list' }).click();
  await expect(waiterPage.getByTestId('waitlist-active-block')).toContainText('Position #1');

  const adminCtx = await browser.newContext();
  const adminPage = await adminCtx.newPage();
  const adminCreds = randomAccount('wladm');
  await signUpVerifyAndSignIn(adminPage, adminCreds);
  grantAdminCli(adminCreds.email);
  await adminPage.goto(`/admin/race-days/${LIFECYCLE_DAY}`);
  await waitReady(adminPage);
  await expect(adminPage.getByTestId('admin-waitlist-panel')).toContainText('1 waiting');
  await expect(adminPage.getByRole('link', { name: /offer hold time/i })).toHaveAttribute(
    'href',
    /\/admin\/settings#setting-waitlist-offer-minutes/,
  );

  // Free one seat, enqueue advance_waitlist, and run the jobs endpoint to send the offer email.
  await withDb(async (client) => {
    await client.query(`DELETE FROM seat_claims WHERE race_day_id = $1 AND seat_id = $2`, [dayId, seatIds[0]!]);
    await client.query(
      `INSERT INTO outbox (kind, payload, dedupe_key) VALUES ('advance_waitlist', $1::jsonb, $2)`,
      [JSON.stringify({ raceDayId: dayId, standId }), `advance_waitlist:${dayId}:${standId}:e2e:${Date.now()}`],
    );
  });
  const offerUrl = await readWaitlistOfferUrl(request, waiterCreds.email);
  const offerRes = await waiterPage.goto(offerUrl);
  expect(offerRes?.headers()['referrer-policy']).toBe('same-origin');
  await waitReady(waiterPage);
  await expect(waiterPage.getByTestId('waitlist-offer-card')).toBeVisible();
  await expect(waiterPage.getByTestId('waitlist-countdown-time')).toHaveAttribute('aria-live', 'off');

  const otherCtx = await browser.newContext();
  const otherPage = await otherCtx.newPage();
  await otherPage.goto(`/race-days/${LIFECYCLE_DAY}?stand=${WAITLIST_STAND}`);
  await waitReady(otherPage);
  const heldNode = otherPage.locator('[data-seat-state="waitlist_held"]').first();
  await expect(heldNode).toBeVisible();
  await expect(heldNode).toHaveAttribute('aria-disabled', 'true');

  await waiterPage.getByRole('button', { name: 'Claim and pay' }).click();
  await expect(waiterPage).toHaveURL(/\/checkout\/RR/);
  await expect(waiterPage.locator('main')).not.toContainText(/Add \d+ minutes/);

  await Promise.all([waiterCtx.close(), otherCtx.close(), adminCtx.close()]);
});

test('no-JS join, error summary, leave, and keyboard-only waiting list flow', async ({ browser }) => {
  const { dayId } = await sellOutStand(FORMS_DAY);

  const signedIn = await browser.newContext();
  await createVerifiedSession(signedIn, randomCreds('wlnojs'));
  const noJsCtx = await browser.newContext({
    javaScriptEnabled: false,
    storageState: await signedIn.storageState(),
  });
  const noJsPage = await noJsCtx.newPage();
  const res = await noJsPage.goto(`${SITE_URL}/race-days/${FORMS_DAY}?stand=${WAITLIST_STAND}`);
  expect(res?.status()).toBe(200);

  // Trigger a real server-side refusal (sales closed) without JS to verify error summary & kept value.
  await noJsPage.locator('#waitlist-quantity').selectOption('2');
  await withDb(async (client) => {
    await client.query(`UPDATE race_days SET status = 'closed' WHERE id = $1`, [dayId]);
  });
  await noJsPage.getByRole('button', { name: 'Join the waiting list' }).click();
  await expect(noJsPage.getByRole('alert', { name: 'Could not complete your' })).toBeVisible();
  await expect(noJsPage.locator('#waitlist-quantity')).toHaveValue('2');

  await withDb(async (client) => {
    await client.query(`UPDATE race_days SET status = 'on_sale' WHERE id = $1`, [dayId]);
  });
  await noJsPage.getByRole('button', { name: 'Join the waiting list' }).click();
  await expect(noJsPage.getByTestId('waitlist-active-block')).toContainText('Position #1');
  await noJsPage.getByRole('button', { name: 'Leave waiting list' }).click();
  await expect(noJsPage.locator('#waitlist-quantity')).toBeVisible();

  // Keyboard-only join flow with JS error-focus check.
  const kbCtx = await browser.newContext();
  await createVerifiedSession(kbCtx, randomCreds('wlkb'));
  const kbPage = await kbCtx.newPage();
  await kbPage.goto(`/race-days/${FORMS_DAY}?stand=${WAITLIST_STAND}`);
  await waitReady(kbPage);
  await kbPage.locator('#waitlist-quantity').focus();
  await kbPage.keyboard.press('Tab');
  await expect(kbPage.getByRole('button', { name: 'Join the waiting list' })).toBeFocused();
  await kbPage.keyboard.press('Enter');
  await expect(kbPage.getByTestId('waitlist-active-block')).toContainText('Position #1');

  await Promise.all([noJsCtx.close(), signedIn.close(), kbCtx.close()]);
});

test('a seat that becomes free while people wait is shown as kept for them, not for sale', async ({ page }) => {
  const day = await sellOutStand(QUEUE_DAY, 2);
  const waiter = randomCreds('wlqueue');
  const context = await page.context().browser()!.newContext();
  await createVerifiedSession(context, waiter);
  await context.close();
  await insertWaitlistEntry(day, waiter.email, 'waiting');

  await page.goto(`/race-days/${QUEUE_DAY}?stand=${WAITLIST_STAND}`);
  await waitReady(page);
  await expect(page.getByTestId('waitlist-stand-panel').getByRole('heading')).toHaveText(/go to the waiting list first/);
  await expect(page.locator('[data-seat-state="waitlist_held"]')).toHaveCount(2);
  await expect(page.locator('[data-seat-state="free"]')).toHaveCount(0);
});
