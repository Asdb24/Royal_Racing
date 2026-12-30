import { expect, test, type Page } from '@playwright/test';
import { createVerifiedUserViaAuth, openPayDb } from './checkout-support';
import { SITE_URL, serverSecret } from './support/environment';
import type { CapturedMail } from './support/mail-catcher';
import { extractActionUrl, findMail } from './support/mailbox';

// No other spec uses this day, because the test moves its start time.
const DAY = 'kyoto-2027-11-21';
const LINK = '/alerts/unsubscribe?token=';

function dayReminder(page: Page) {
  return page.locator('section[aria-labelledby="race-day-alerts-heading"] details').first();
}

/** Staff move the first race by half an hour, back and forth between runs. */
async function moveFirstRace(page: Page): Promise<void> {
  await page.goto(`/admin/race-days/${DAY}`);
  await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
  const field = page.locator('#schedule-first-race-at');
  const [date, clock] = (await field.inputValue()).split('T') as [string, string];
  const minutes = Number(clock.slice(3, 5));
  const moved = String((minutes + 30) % 60).padStart(2, '0');
  await field.fill(`${date}T${clock.slice(0, 2)}:${moved}`);
  await page.locator('#schedule-note').fill('Television schedule changed');
  await page.getByRole('button', { name: 'Save schedule' }).click();
  await expect(page.getByText('Race day schedule updated.')).toBeVisible();
}

/** One run hands the change out to subscribers and the next one sends the mail. */
async function runJobsUntilMail(page: Page, email: string): Promise<CapturedMail> {
  let mail: CapturedMail | null = null;
  await expect
    .poll(async () => {
      const res = await page.request.post(`${SITE_URL}/api/internal/jobs`, {
        headers: { Authorization: `Bearer ${serverSecret('JOBS_SECRET')}` },
      });
      expect(res.ok()).toBe(true);
      mail = await findMail(email, LINK);
      return mail !== null;
    }, { timeout: 30_000 })
    .toBe(true);
  return mail!;
}

test('a reminder is saved, changed, removed and saved again', async ({ page }) => {
  test.setTimeout(90_000);
  const { pool } = await openPayDb();
  try {
    await createVerifiedUserViaAuth(page, pool, { prefix: 'alert-edit' });
    await page.goto(`/race-days/${DAY}`);
    await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
    const reminder = dayReminder(page);
    const section = page.locator('section[aria-labelledby="race-day-alerts-heading"]');

    await reminder.locator('summary').click();
    await reminder.getByRole('button', { name: 'Save reminder' }).click();
    await expect(section.getByText('Reminder saved.')).toBeVisible();
    await reminder.getByLabel('Tickets go on sale').uncheck();
    await reminder.getByRole('button', { name: 'Update reminder' }).click();
    await expect(reminder.getByLabel('Tickets go on sale')).not.toBeChecked();

    await reminder.getByRole('button', { name: 'Remove reminder' }).click();
    await expect(section.getByText('Reminder removed.')).toBeVisible();
    await expect(section.getByText('Reminder on')).toHaveCount(0);
    await expect(reminder.getByRole('button', { name: 'Remove reminder' })).toHaveCount(0);

    await reminder.getByRole('button', { name: 'Save reminder' }).click();
    await expect(section.getByText('Reminder saved.')).toBeVisible();
    await page.goto('/account#alerts');
    await expect(page.locator('#alerts').getByRole('listitem')).toHaveCount(1);
    await page.getByRole('button', { name: /^Stop reminder/ }).click();
    await expect(page.locator('#alerts').getByText('Reminder removed.')).toBeVisible();
  } finally {
    await pool.end();
  }
});

test('a moved start time is mailed, and the mail link stops the reminder only after a button press', async ({ browser, page }) => {
  test.setTimeout(120_000);
  const { pool } = await openPayDb();
  const staffContext = await browser.newContext();
  const plainContext = await browser.newContext({ javaScriptEnabled: false });
  try {
    const user = await createVerifiedUserViaAuth(page, pool, { prefix: 'alert-mail' });
    await page.goto(`/race-days/${DAY}`);
    await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
    await dayReminder(page).locator('summary').click();
    await dayReminder(page).getByRole('button', { name: 'Save reminder' }).click();
    await expect(page.getByText('Reminder saved.')).toBeVisible();

    const staffPage = await staffContext.newPage();
    const staff = await createVerifiedUserViaAuth(staffPage, pool, { prefix: 'alert-staff' });
    await pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [staff.id]);
    await moveFirstRace(staffPage);

    const url = extractActionUrl(await runJobsUntilMail(page, user.email), LINK);
    const countAlerts = async () =>
      (await pool.query('SELECT 1 FROM race_alerts WHERE user_id = $1', [user.id])).rowCount;
    const plain = await plainContext.newPage();
    const res = await plain.goto(url);
    expect(res?.headers()['referrer-policy']).toBe('same-origin');
    expect(await plain.title()).not.toContain('RRA1');
    await expect(plain.getByText('Nothing changes until you press the button below.')).toBeVisible();
    expect(await countAlerts()).toBe(1);

    await plain.getByRole('button', { name: 'Stop this reminder' }).click();
    await expect(plain.getByRole('heading', { name: 'You are unsubscribed' })).toBeVisible();
    expect(await countAlerts()).toBe(0);
    await plain.goto(url);
    await expect(plain.getByText('already been removed')).toBeVisible();
  } finally {
    await staffContext.close();
    await plainContext.close();
    await pool.end();
  }
});

test('guests see one invitation to sign in, and a broken mail link says what to do', async ({ page }) => {
  await page.goto(`/race-days/${DAY}`);
  await expect(page.getByRole('link', { name: 'Sign in to set reminder' })).toHaveCount(1);
  await page.goto(`${LINK}not-a-real-token`);
  await expect(page.getByText('invalid or has expired')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Manage reminders in Account' })).toBeVisible();
});
