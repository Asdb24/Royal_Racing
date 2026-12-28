import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  clickHoldAndWaitBar,
  createVerifiedSession,
  randomCreds,
  resetDayOrders,
  selectSeatOnMap,
  selectStand,
  setOrderRemainingSeconds,
  SITE_URL,
  waitHydrated,
  withDb,
} from './seats-fixture';

const DAY_SLUG = 'churchill-downs-2027-05-01';
const SHOT_DIR = path.resolve(process.cwd(), '../reports/p3-seats-flow');

test.beforeEach(async () => {
  await resetDayOrders(DAY_SLUG);
});

test('1. hold 2 seats, reload persists, second guest sees seats held', async ({ browser }) => {
  test.setTimeout(60_000);
  mkdirSync(SHOT_DIR, { recursive: true });
  const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p1 = await ctx1.newPage();
  const p2 = await ctx2.newPage();

  await createVerifiedSession(ctx1, randomCreds('h1'));
  await createVerifiedSession(ctx2, randomCreds('h2'));

  await p1.goto(`/race-days/${DAY_SLUG}`);
  await waitHydrated(p1);
  await selectStand(p1, 'finish');
  await selectSeatOnMap(p1, 'E9');
  await selectSeatOnMap(p1, 'E10');
  const code = await clickHoldAndWaitBar(p1);

  await expect(p1.getByTestId('hold-bar')).toContainText('E9, E10');
  await expect(p1.getByTestId('countdown-time')).toBeVisible();
  await p1.screenshot({ path: path.join(SHOT_DIR, 'en-1440-holdbar.png'), fullPage: false });

  await p1.reload();
  await waitHydrated(p1);
  await expect(p1.getByTestId('hold-bar')).toHaveAttribute('data-order-code', code);

  await p2.goto(`/race-days/${DAY_SLUG}?stand=finish`);
  await waitHydrated(p2);
  await expect(p2.locator('[data-seat-key="E9"]')).toHaveAttribute('data-seat-state', 'held');
  await expect(p2.locator('[data-seat-key="E10"]')).toHaveAttribute('data-seat-state', 'held');

  await ctx1.close();
  await ctx2.close();
});

test('2. contention losing 1 of 2 seats names exact taken seat and keeps the other', async ({ browser }) => {
  const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p1 = await ctx1.newPage();
  const p2 = await ctx2.newPage();
  await createVerifiedSession(ctx1, randomCreds('c1'));
  await createVerifiedSession(ctx2, randomCreds('c2'));

  await p1.goto(`/race-days/${DAY_SLUG}?stand=finish`);
  await p2.goto(`/race-days/${DAY_SLUG}?stand=finish`);
  await waitHydrated(p1);
  await waitHydrated(p2);

  await selectSeatOnMap(p1, 'E9');
  await selectSeatOnMap(p2, 'E9');
  await selectSeatOnMap(p2, 'E10');

  await clickHoldAndWaitBar(p1);

  await p2.locator('[data-testid="seat-summary-panel"] button', { hasText: 'Hold seats' }).click();
  await expect(p2.locator('[data-testid="seat-summary-panel"] [role="alert"]')).toContainText('E9');
  await expect(p2.locator('[data-testid="seat-summary-panel"]')).toContainText('E10');
  await expect(p2.locator('[data-seat-key="E10"]')).toHaveAttribute('aria-pressed', 'true');

  await ctx1.close();
  await ctx2.close();
});

test('3. unauthenticated hold redirects to sign-in and returns with selected seats preserved', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const creds = randomCreds('ret');
  await page.goto(`/race-days/${DAY_SLUG}?stand=main`);
  await waitHydrated(page);
  await selectSeatOnMap(page, 'D8');
  await selectSeatOnMap(page, 'D9');
  await page.locator('[data-testid="seat-summary-panel"] button', { hasText: 'Hold seats' }).click();
  await expect(page).toHaveURL(/\/sign-in\?next=/);

  await page.request.post(`${SITE_URL}/api/auth/sign-up/email`, {
    headers: { Origin: SITE_URL },
    data: { name: creds.name, email: creds.email, password: creds.password, locale: 'en' },
  });
  await withDb(async (client) => {
    await client.query('UPDATE users SET email_verified = true WHERE lower(email) = lower($1)', [creds.email]);
  });

  await page.locator('#signin-email').fill(creds.email);
  await page.locator('#signin-password').fill(creds.password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(new RegExp(`/race-days/${DAY_SLUG}`));
  await waitHydrated(page);
  await expect(page.locator('[data-seat-key="D8"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-seat-key="D9"]')).toHaveAttribute('aria-pressed', 'true');
  await ctx.close();
});

test('4. selecting 7th seat alerts limit and blocks selection', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`/race-days/${DAY_SLUG}?stand=main`);
  await waitHydrated(page);

  for (const k of ['E6', 'E7', 'E8', 'E9', 'E10', 'E11']) {
    await selectSeatOnMap(page, k);
  }
  await page.locator('[data-seat-key="E12"]').click();
  await expect(page.locator('[role="alert"]').first()).toContainText('6 seats');
  await expect(page.locator('[data-seat-key="E12"]')).toHaveAttribute('aria-pressed', 'false');
  await ctx.close();
});

test('5. DB expires_at in past shows Hold expired within 10s with Choose seats again', async ({ browser }) => {
  test.setTimeout(40_000);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await createVerifiedSession(ctx, randomCreds('exp'));
  await page.goto(`/race-days/${DAY_SLUG}?stand=main`);
  await waitHydrated(page);
  await selectSeatOnMap(page, 'E9');
  const code = await clickHoldAndWaitBar(page);

  await setOrderRemainingSeconds(code, -5);
  await expect(page.getByTestId('hold-bar')).toHaveAttribute('data-expired', 'true', { timeout: 12_000 });
  await expect(page.getByTestId('hold-bar')).toContainText('Hold expired');
  await expect(page.getByTestId('hold-bar').getByRole('link', { name: 'Choose seats again' })).toBeVisible();
  await ctx.close();
});

test('6. 2-minute urgent warning, Add 10 minutes extension, and pause auto-refresh', async ({ browser }) => {
  test.setTimeout(40_000);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await createVerifiedSession(ctx, randomCreds('ext'));
  await page.goto(`/race-days/${DAY_SLUG}?stand=main`);
  await waitHydrated(page);
  await selectSeatOnMap(page, 'E9');
  const code = await clickHoldAndWaitBar(page);

  await setOrderRemainingSeconds(code, 90);
  await expect(page.getByTestId('hold-bar')).toContainText('Less than 2 minutes left', { timeout: 12_000 });
  await expect(page.getByTestId('hold-bar').locator('[role="status"]')).toContainText(/2 minutes left/);

  await page.getByTestId('hold-bar').getByRole('button', { name: 'Add 10 minutes' }).click();
  await expect(page.getByTestId('hold-bar')).toContainText('1 extension left');

  const pauseBtn = page.getByRole('button', { name: 'Pause refresh' });
  await pauseBtn.click();
  await expect(page.getByRole('button', { name: 'Resume refresh' })).toBeVisible();
  await expect(page.getByText('Auto-refresh paused.')).toBeVisible();
  await ctx.close();
});

test('7 & 8. keyboard-only arrow/Space/Enter hold with rich aria-label and text list selection', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await createVerifiedSession(ctx, randomCreds('kbd'));
  await page.goto(`/race-days/${DAY_SLUG}?stand=finish`);
  await waitHydrated(page);

  const e8 = page.locator('[data-seat-key="E8"]');
  const aria = await e8.getAttribute('aria-label');
  expect(aria).toMatch(/Finish stand, row E, seat 8.*\$280.*available/i);

  await e8.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-seat-key="E9"]')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.locator('[data-seat-key="E9"]')).toHaveAttribute('aria-pressed', 'true');

  // Choose another seat via SeatList chips
  const e10Chip = page.locator('[role="group"][aria-label^="Seats in row"] button', { hasText: /^E10$/ });
  await e10Chip.click();
  await expect(e10Chip).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-seat-key="E10"]')).toHaveAttribute('aria-pressed', 'true');

  // Hold via keyboard Enter on the Hold seats button
  const holdBtn = page.locator('[data-testid="seat-summary-panel"] button', { hasText: 'Hold seats' });
  await holdBtn.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('hold-bar')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('hold-bar')).toContainText('E9, E10');
  await ctx.close();
});

test('standing area holds multiple places and shows clean plural copy', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await createVerifiedSession(ctx, randomCreds('stand'));
  await page.goto(`/race-days/${DAY_SLUG}?stand=standing`);
  await waitHydrated(page);

  const picker = page.getByTestId('standing-picker');
  await picker.getByLabel('Number of guests').selectOption('2');
  await picker.getByRole('button', { name: 'Hold standing places' }).click();
  const bar = page.getByTestId('hold-bar');
  await expect(bar).toBeVisible({ timeout: 15_000 });
  await expect(bar).toContainText('Holding 2 standing places');
  await expect(bar).not.toContainText('{count');
  await ctx.close();
});

test('9 & 10. 360px mobile zoom >= 24px without overflow, block switch, and offline refresh keeps map', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(`/race-days/${DAY_SLUG}?stand=finish`);
  await waitHydrated(page);

  await expect.poll(
    () => page.locator('svg[role="group"][data-track-shape]').getAttribute('viewBox'),
    { timeout: 5_000 },
  ).not.toBe('0 0 678 398');

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  const seatRect = await page.locator('[data-seat-key]').first().boundingBox();
  expect(seatRect && seatRect.width >= 24 && seatRect.height >= 24).toBe(true);

  const nextBlockBtn = page.getByRole('button', { name: 'Next block' });
  await nextBlockBtn.click();
  await expect(page.locator('[data-seat-key]').first()).toBeVisible();

  await page.route('**/api/race-days/*/availability*', (route) => route.abort('internetdisconnected'));
  await page.getByRole('button', { name: 'Refresh now' }).click();
  await expect(page.getByText('Could not update seat availability. Showing the last loaded map.')).toBeVisible();
  expect(await page.locator('[data-seat-key]').count()).toBeGreaterThan(0);
  await ctx.close();
});
