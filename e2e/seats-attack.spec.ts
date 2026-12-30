import { expect, test } from '@playwright/test';
import {
  clickHoldAndWaitBar,
  createVerifiedSession,
  getSeatIdsForStand,
  randomCreds,
  resetDayOrders,
  selectSeatOnMap,
  setOrderRemainingSeconds,
  waitHydrated,
  withDb,
} from './seats-fixture';

const DAY_SLUG = 'churchill-downs-2027-11-27';
const OTHER_DAY_SLUG = 'tokyo-2027-05-30';

test.beforeEach(async () => {
  await resetDayOrders(DAY_SLUG);
});

test('attack 1: 30 concurrent browsers race for the exact same seat cluster -> exactly 1 succeeds', async ({ browser }) => {
  test.setTimeout(240_000);
  const contexts = await Promise.all(
    Array.from({ length: 30 }, () => browser.newContext({ viewport: { width: 800, height: 600 } })),
  );
  try {
    const pages: Awaited<ReturnType<(typeof contexts)[number]['newPage']>>[] = [];
    for (let i = 0; i < contexts.length; i += 3) {
      const batch = contexts.slice(i, i + 3);
      await Promise.all(batch.map((ctx, idx) => createVerifiedSession(ctx, randomCreds(`r${i + idx}`))));
      const batchPages = await Promise.all(batch.map((ctx) => ctx.newPage()));
      for (const p of batchPages) {
        await p.goto(`/race-days/${DAY_SLUG}?stand=finish`);
        await waitHydrated(p);
        await selectSeatOnMap(p, 'E9');
        await selectSeatOnMap(p, 'E10');
        await p.getByRole('button', { name: 'Pause refresh' }).click();
      }
      pages.push(...batchPages);
    }

    await Promise.all(
      pages.map((p) =>
        p.locator('[data-testid="seat-summary-panel"] button', { hasText: 'Hold seats' }).click(),
      ),
    );
    await Promise.all(
      pages.map((p) =>
        expect(
          p.getByTestId('hold-bar').or(p.locator('[data-testid="seat-summary-panel"] [role="alert"]:not(:empty)')),
        ).toBeVisible({ timeout: 30_000 }),
      ),
    );

    const winners = (await Promise.all(pages.map((p) => p.getByTestId('hold-bar').count()))).filter((n) => n > 0).length;
    expect(winners).toBe(1);

    const dbSummary = await withDb(async (client) => {
      const res = await client.query<{ claims: number; orders: number }>(
        `SELECT count(*)::int AS claims, count(DISTINCT order_id)::int AS orders
         FROM seat_claims
         WHERE race_day_id = (SELECT id FROM race_days WHERE slug = $1) AND state = 'held'`,
        [DAY_SLUG],
      );
      return res.rows[0]!;
    });
    expect(dbSummary).toEqual({ claims: 2, orders: 1 });
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});

test('attack 2 & 3: rapid double-click Hold and two tabs same account yield one pending order', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const creds = randomCreds('dup');
  await createVerifiedSession(ctx, creds);

  const tab1 = await ctx.newPage();
  const tab2 = await ctx.newPage();
  await tab1.goto(`/race-days/${DAY_SLUG}?stand=main`);
  await tab2.goto(`/race-days/${DAY_SLUG}?stand=main`);
  await waitHydrated(tab1);
  await waitHydrated(tab2);

  await selectSeatOnMap(tab1, 'E8');
  await tab1.locator('[data-testid="seat-summary-panel"] button', { hasText: 'Hold seats' }).dblclick();
  await expect(tab1.getByTestId('hold-bar')).toBeVisible({ timeout: 15_000 });
  const code = (await tab1.getByTestId('hold-bar').getAttribute('data-order-code'))!;
  await expect(tab2.getByTestId('hold-bar')).toHaveAttribute('data-order-code', code, { timeout: 12_000 });

  const pendingCount = await withDb(async (client) => {
    const res = await client.query<{ c: number }>(
      `SELECT count(*)::int AS c FROM orders WHERE user_id = (SELECT id FROM users WHERE lower(email) = lower($1)) AND status = 'pending'`,
      [creds.email],
    );
    return res.rows[0]!.c;
  });
  expect(pendingCount).toBe(1);
  await ctx.close();
});

test('attack 4, 5 & 6: globe switch before and after hold, Back button, and expiry right at checkout click', async ({ browser }) => {
  test.setTimeout(60_000);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await createVerifiedSession(ctx, randomCreds('nav'));

  await page.goto(`/race-days/${DAY_SLUG}?stand=finish`);
  await waitHydrated(page);
  await selectSeatOnMap(page, 'E9');

  // Switch EN -> JA via globe button BEFORE holding: selected seat stays preserved
  await page.locator('.rr-lang-trigger').click();
  await page.locator('.rr-lang-popover a', { hasText: '日本語' }).click();
  await expect(page).toHaveURL(new RegExp(`/ja/race-days/${DAY_SLUG}`));
  await waitHydrated(page);
  await expect(page.locator('[data-seat-key="E9"]')).toHaveAttribute('aria-pressed', 'true');

  const code = await clickHoldAndWaitBar(page);
  await expect(page.getByTestId('hold-bar').getByRole('link', { name: 'お支払いへ進む' })).toHaveAttribute('href', `/ja/checkout/${code}`);

  // Switch JA -> VI via globe button AFTER holding: order and seat stay preserved
  await page.locator('.rr-lang-trigger').click();
  await page.locator('.rr-lang-popover a', { hasText: 'Tiếng Việt' }).click();
  await expect(page).toHaveURL(new RegExp(`/vi/race-days/${DAY_SLUG}`));
  await waitHydrated(page);
  await expect(page.getByTestId('hold-bar')).toHaveAttribute('data-order-code', code);
  await expect(page.locator('[data-seat-key="E9"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('hold-bar').getByRole('link', { name: 'Đi tới thanh toán' })).toHaveAttribute('href', `/vi/checkout/${code}`);

  // Navigate forward and click Back -> hold bar still intact
  await page.goto('/vi/season');
  await page.goBack();
  await waitHydrated(page);
  await expect(page.getByTestId('hold-bar')).toHaveAttribute('data-order-code', code);

  // The hold ends just before the click: checkout must not offer to take payment
  await setOrderRemainingSeconds(code, -1);
  await page.getByTestId('hold-bar').getByRole('link', { name: 'Đi tới thanh toán' }).click();
  await expect(page).toHaveURL(new RegExp(`/vi/checkout/${code}`));
  await expect(page.locator('main').getByText('Đã hết giờ giữ ghế').first()).toBeVisible();
  await expect(page.getByTestId('checkout-pay-button')).toHaveCount(0);
  await page.getByRole('link', { name: 'Chọn lại ghế' }).click();
  await expect(page).toHaveURL(new RegExp(`/vi/race-days/${DAY_SLUG}`));
  await ctx.close();
});

test('attack 7: JavaScript disabled holds seats via HTML form list', async ({ browser }) => {
  const authCtx = await browser.newContext();
  const creds = randomCreds('nojs');
  await createVerifiedSession(authCtx, creds, 'en');
  const cookies = await authCtx.cookies();
  await authCtx.close();

  const noJsCtx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1280, height: 800 } });
  await noJsCtx.addCookies(cookies);
  const page = await noJsCtx.newPage();

  await page.goto(`/race-days/${DAY_SLUG}?stand=main`);
  const checkboxes = page.locator('input[type="checkbox"][name="seatId"]');
  await expect(checkboxes.first()).toBeVisible();
  await checkboxes.nth(0).check();
  await checkboxes.nth(1).check();
  await page.getByRole('button', { name: 'Hold selected seats' }).click();
  await expect(page).toHaveURL(/held=1/);
  await expect(page.getByTestId('hold-bar')).toBeVisible();
  await noJsCtx.close();
});

test('attack 8: tampered Server Action form (non-numeric raceDayId, 7 seats, other-day seat) writes 0 orders', async ({ browser }) => {
  const authCtx = await browser.newContext();
  const creds = randomCreds('tamper');
  await createVerifiedSession(authCtx, creds);
  const cookies = await authCtx.cookies();
  await authCtx.close();

  const [tokyoSeat] = await getSeatIdsForStand(OTHER_DAY_SLUG, 'main', ['E9']);
  const noJsCtx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1280, height: 800 } });
  await noJsCtx.addCookies(cookies);
  const page = await noJsCtx.newPage();

  // Case A: non-numeric raceDayId
  await page.goto(`/race-days/${DAY_SLUG}?stand=main`);
  await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>('noscript form input[name="raceDayId"]') ??
      document.querySelector<HTMLInputElement>('form input[name="raceDayId"]');
    if (input) input.value = 'not-a-number';
    const cb = document.querySelector<HTMLInputElement>('input[type="checkbox"][name="seatId"]');
    if (cb) cb.checked = true;
  });
  await page.getByRole('button', { name: 'Hold selected seats' }).click();
  await expect(page).toHaveURL(/holdError=INVALID_SELECTION/);

  // Case B: 7 seats checked
  await page.goto(`/race-days/${DAY_SLUG}?stand=main`);
  const cbs = page.locator('input[type="checkbox"][name="seatId"]');
  for (let i = 0; i < 7; i += 1) await cbs.nth(i).check();
  await page.getByRole('button', { name: 'Hold selected seats' }).click();
  await expect(page).toHaveURL(/holdError=INVALID_SELECTION/);

  // Case C: seat ID belonging to Tokyo inserted into Churchill Downs form
  await page.goto(`/race-days/${DAY_SLUG}?stand=main`);
  await page.evaluate((foreignId) => {
    const firstCb = document.querySelector<HTMLInputElement>('input[type="checkbox"][name="seatId"]');
    if (firstCb) {
      firstCb.value = String(foreignId);
      firstCb.checked = true;
    }
  }, tokyoSeat);
  await page.getByRole('button', { name: 'Hold selected seats' }).click();
  await expect(page).toHaveURL(/holdError=INVALID_SELECTION/);

  const ordersCount = await withDb(async (client) => {
    const res = await client.query<{ c: number }>(
      `SELECT count(*)::int AS c FROM orders WHERE user_id = (SELECT id FROM users WHERE lower(email) = lower($1))`,
      [creds.email],
    );
    return res.rows[0]!.c;
  });
  expect(ordersCount).toBe(0);
  await noJsCtx.close();
});
