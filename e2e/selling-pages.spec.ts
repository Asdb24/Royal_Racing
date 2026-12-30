import crypto from 'node:crypto';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createVerifiedUserViaAuth, ensureShotsDir, openPayDb } from './checkout-support';
import { AXE_TAGS } from './seats-fixture';
import { SHOTS_DIR } from './support/environment';
import { extractPdfText } from './support/pdf-text';

const shot = (name: string) => path.join(SHOTS_DIR, name);

const FIXED_USD_SLUGS = [
  'churchill-downs-2027-05-01',
  'churchill-downs-2027-11-27',
  'del-mar-2027-09-05',
  'saratoga-2027-08-28',
  'keeneland-2027-10-23',
  'belmont-park-2027-06-05',
] as const;

const FIXED_JP_SLUGS = [
  'chukyo-2027-03-28', 'hanshin-2027-03-21', 'nakayama-2027-03-27', 'nakayama-2027-04-18',
  'nakayama-2027-09-05', 'nakayama-2027-09-12', 'nakayama-2027-09-19', 'nakayama-2027-09-26',
  'nakayama-2027-12-04', 'nakayama-2027-12-05', 'nakayama-2027-12-19', 'kyoto-2027-10-02',
  'kyoto-2027-10-03', 'kyoto-2027-10-17', 'kyoto-2027-10-23', 'kyoto-2027-10-24',
  'kyoto-2027-10-30', 'kyoto-2027-11-06', 'kyoto-2027-11-07', 'kyoto-2027-11-21',
  'tokyo-2027-10-02', 'tokyo-2027-10-03', 'tokyo-2027-10-09', 'tokyo-2027-10-10',
  'tokyo-2027-10-11', 'tokyo-2027-11-06', 'tokyo-2027-11-07', 'tokyo-2027-11-13',
  'hanshin-2027-09-04', 'hanshin-2027-09-05', 'hanshin-2027-09-11', 'hanshin-2027-09-12',
  'hanshin-2027-09-25', 'hanshin-2027-09-26', 'hanshin-2027-12-11', 'hanshin-2027-12-12',
  'hanshin-2027-12-19', 'hanshin-2027-12-26', 'tokyo-2027-05-30', 'obihiro-2027-12-29',
  'nakayama-2027-12-26', 'kyoto-2027-10-11', 'hanshin-2027-12-25',
] as const;

test.beforeAll(ensureShotsDir);

async function findFreeUsdMainDay(pool: Awaited<ReturnType<typeof openPayDb>>['pool']): Promise<string> {
  const res = await pool.query<{ slug: string }>(
    `
    SELECT rd.slug
    FROM race_days rd
    JOIN venues v ON v.id = rd.venue_id
    JOIN race_day_stands rds ON rds.race_day_id = rd.id
    JOIN stands st ON st.id = rds.stand_id AND st.code = 'main' AND st.kind = 'reserved'
    WHERE rd.status = 'on_sale'
      AND v.currency = 'USD'
      AND rd.first_race_at > now() + interval '14 days'
      AND rd.id % $1::int = $2::int
      AND NOT (rd.slug = ANY($3::text[]))
      AND EXISTS (SELECT 1 FROM races r WHERE r.race_day_id = rd.id)
      AND (
        SELECT count(*) FROM seats s
        WHERE s.stand_id = st.id AND s.row = 'E' AND s.number IN (9, 10)
          AND NOT EXISTS (
            SELECT 1 FROM seat_claims sc
            WHERE sc.race_day_id = rd.id AND sc.seat_id = s.id
              AND (sc.state = 'sold' OR sc.expires_at > now())
          )
      ) = 2
    ORDER BY rd.first_race_at ASC, rd.id ASC
    LIMIT 1
    `,
    [test.info().config.workers, test.info().parallelIndex, [...FIXED_USD_SLUGS]],
  );
  const slug = res.rows[0]?.slug;
  if (!slug) throw new Error('No USD race day with free main E9 & E10');
  return slug;
}

async function findOvalUsdDay(pool: Awaited<ReturnType<typeof openPayDb>>['pool']): Promise<string> {
  const res = await pool.query<{ slug: string }>(
    `
    SELECT rd.slug
    FROM race_days rd
    JOIN venues v ON v.id = rd.venue_id
    WHERE rd.status = 'on_sale'
      AND v.currency = 'USD'
      AND v.direction <> 'straight'
      AND rd.id % $1::int = $2::int
      AND NOT (rd.slug = ANY($3::text[]))
      AND EXISTS (SELECT 1 FROM races r WHERE r.race_day_id = rd.id)
      AND EXISTS (
        SELECT 1 FROM race_day_stands rds
        JOIN stands st ON st.id = rds.stand_id
        WHERE rds.race_day_id = rd.id AND st.code = 'bend' AND st.covered = false
      )
      AND EXISTS (
        SELECT 1 FROM race_day_stands rds
        JOIN stands st ON st.id = rds.stand_id
        WHERE rds.race_day_id = rd.id AND st.code = 'finish'
      )
      AND EXISTS (
        SELECT 1 FROM race_day_stands rds
        JOIN stands st ON st.id = rds.stand_id
        WHERE rds.race_day_id = rd.id AND st.code = 'main' AND st.kind = 'reserved'
          AND EXISTS (SELECT 1 FROM seats s WHERE s.stand_id = st.id AND s.row = 'E')
      )
    ORDER BY rd.first_race_at ASC, rd.id ASC
    LIMIT 1
    `,
    [test.info().config.workers, test.info().parallelIndex, [...FIXED_USD_SLUGS]],
  );
  const slug = res.rows[0]?.slug;
  if (!slug) throw new Error('No USD oval race day with uncovered bend, finish, and main row E');
  return slug;
}

async function assertCleanA11y(page: Page, context: string): Promise<void> {
  // Contrast is only right once the ticket has finished fading in. Scroll-driven motion never finishes.
  await page.waitForFunction(
    () =>
      document
        .getAnimations()
        .every((a) => a.timeline !== document.timeline || a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity),
    undefined,
    { timeout: 10_000 },
  );
  const res = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
  expect(res.violations, `axe violations on ${context}`).toEqual([]);
}

async function assertNoOverflow(page: Page, label: string): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, `horizontal overflow on ${label}`).toBeLessThanOrEqual(1);
}

async function runSeatAndCheckoutChecks(page: Page, daySlug: string): Promise<string> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/race-days/${daySlug}?stand=main#stand-main`);
  await page.waitForFunction(() => document.documentElement.dataset.motionReady === '1');
  expect(await page.locator('[data-row-label="E"]').count()).toBe(5);
  await page.locator('[data-seat-key="E9"]').focus();
  await expect(page.locator('[data-row-highlight="E"]')).toBeVisible();
  await page.keyboard.press(' ');
  await page.screenshot({ path: shot('seatmap-en-1440-active-row.png') });

  await page.getByRole('button', { name: 'Hold seats', exact: true }).click();
  const checkoutLink = page.getByTestId('booking-checkout-link');
  await expect(checkoutLink).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Hold seats', exact: true })).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('data-booking-checkout', 'active');
  const holdBarHref = await page.getByTestId('hold-bar').locator('a').first().getAttribute('href');
  expect(await checkoutLink.getAttribute('href')).toBe(holdBarHref);
  await page.screenshot({ path: shot('seatmap-en-1440-post-hold.png') });

  await page.locator('[data-seat-key="E10"]').click();
  await expect(page.getByRole('button', { name: 'Hold seats', exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-booking-checkout', 'active');
  await page.locator('[data-seat-key="E10"]').click();
  await expect(checkoutLink).toBeVisible();

  await checkoutLink.click();
  await expect(page).toHaveURL(/\/checkout\//, { timeout: 30_000 });
  await expect(page.getByTestId('hold-bar')).toHaveCount(0);
  expect(await page.locator('main').getByText('This is a demo. No real money is charged.').count()).toBe(1);
  expect(await page.locator('main').innerText()).not.toMatch(/Your time|Yours:/);
  expect(await page.locator('select[name^="addon_"]').count()).toBeGreaterThanOrEqual(3);
  await page.locator('select[name^="addon_"]').first().selectOption('1');
  await page.screenshot({ path: shot('checkout-en-1440.png'), fullPage: true });
  return new URL(page.url()).pathname.split('/').pop()!;
}

async function assertNoSmallText(page: Page, selector: string): Promise<void> {
  const small = await page.locator(selector).evaluateAll((els) =>
    els
      .filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim().length > 0))
      .map((el) => ({ tag: el.tagName, size: Number.parseFloat(getComputedStyle(el).fontSize) }))
      .filter((x) => x.size < 16),
  );
  expect(small).toEqual([]);
}

async function assertLargest320(page: Page, label: string): Promise<void> {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.evaluate(() => { document.documentElement.dataset.size = 'largest'; });
  await assertNoOverflow(page, `${label}-320-largest`);
  await page.evaluate(() => { delete document.documentElement.dataset.size; });
}

async function runTicketsAndCancelChecks(page: Page): Promise<void> {
  await page.goto('/tickets');
  await assertCleanA11y(page, 'tickets-en-1440');
  await page.setViewportSize({ width: 390, height: 844 });
  await assertNoSmallText(page, 'article[data-ticket-code] *');
  await assertNoOverflow(page, 'tickets-en-390');
  await assertLargest320(page, 'tickets-en');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: shot('tickets-en-390.png'), fullPage: true });
  await page.emulateMedia({ media: 'print' });
  await page.setViewportSize({ width: 794, height: 1123 });
  await page.screenshot({ path: shot('tickets-print-a4.png'), fullPage: true });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/ja/tickets');
  const card = page.locator('article[data-ticket-code]').first();
  await card.getByRole('link', { name: 'チケットをキャンセル' }).click();
  const dialog = card.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await assertNoSmallText(page, 'article[data-ticket-code] dialog *');
  await dialog.locator('form button[type="submit"]').click();
  await expect(card).toHaveAttribute('data-ticket-status', 'cancelled', { timeout: 15_000 });
}

async function runGatewayOrderAndTicketsChecks(page: Page, checkoutCode: string): Promise<void> {
  await page.goto(`/vi/checkout/${checkoutCode}`);
  await assertCleanA11y(page, 'checkout-vi-1440');
  await assertLargest320(page, 'checkout-vi');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: shot('checkout-vi-390.png'), fullPage: true });
  await page.getByTestId('checkout-pay-button').click();

  await expect(page).toHaveURL(/\/vi\/pay\/simulator\//, { timeout: 30_000 });
  const details = page.getByTestId('simulator-technical-details');
  await expect(details).not.toHaveAttribute('open');
  expect(await page.locator('main').innerText()).not.toMatch(/webhook|HMAC|Sandbox/i);
  await assertLargest320(page, 'gateway-vi');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: shot('gateway-vi-390.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await assertCleanA11y(page, 'gateway-vi-1440');
  await page.screenshot({ path: shot('gateway-vi-1440.png'), fullPage: true });
  await details.locator('summary').click();
  await expect(details).toHaveAttribute('open');
  await page.locator('button[name="outcome"][value="succeeded"]').click();

  await expect(page).toHaveURL(/\/vi\/orders\//, { timeout: 30_000 });
  await expect(page.locator('a[href*="/api/tickets/"]').first()).toBeVisible({ timeout: 20_000 });
  await assertCleanA11y(page, 'order-vi-1440');
  await assertLargest320(page, 'order-vi');
  const invBase = (await page.locator('a[href*="/api/invoices/"]').first().getAttribute('href'))!.split('?')[0]!;
  for (const [loc, expected] of [
    ['en', '2-14-8 Demo-cho, Chiyoda-ku, Tokyo 100-0000, Japan'],
    ['ja', '東京都千代田区デモ町2-14-8'],
    ['vi', 'Quận Chiyoda, Tokyo 100-0000'],
  ] as const) {
    const res = await page.request.get(`${invBase}?locale=${loc}`);
    expect(res.status()).toBe(200);
    expect(await extractPdfText(await res.body())).toContain(expected);
  }
  await runTicketsAndCancelChecks(page);
}

async function checkLongJpyOrder(page: Page, pool: Awaited<ReturnType<typeof openPayDb>>['pool'], userId: string): Promise<void> {
  const day = await pool.query<{ id: number; stand_id: number; seat_id: number; addon_id: number }>(
    `
    SELECT rd.id, rds.stand_id,
      (SELECT s.id FROM seats s WHERE s.stand_id = rds.stand_id ORDER BY s.id LIMIT 1) AS seat_id,
      (SELECT rda.id FROM race_day_add_ons rda WHERE rda.race_day_id = rd.id ORDER BY rda.id LIMIT 1) AS addon_id
    FROM race_days rd
    JOIN venues v ON v.id = rd.venue_id
    JOIN race_day_stands rds ON rds.race_day_id = rd.id
    JOIN stands st ON st.id = rds.stand_id AND st.kind = 'reserved'
    WHERE v.country = 'JP' AND rd.status = 'on_sale'
      AND rd.id % $1::int = $2::int
      AND NOT (rd.slug = ANY($3::text[]))
      AND EXISTS (SELECT 1 FROM races r WHERE r.race_day_id = rd.id)
      AND EXISTS (SELECT 1 FROM race_day_add_ons rda WHERE rda.race_day_id = rd.id)
    ORDER BY rd.first_race_at ASC, rd.id ASC
    LIMIT 1
    `,
    [test.info().config.workers, test.info().parallelIndex, [...FIXED_JP_SLUGS]],
  );
  const row = day.rows[0];
  if (!row) throw new Error('No JP race day with add-on available for long JPY order check');
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const code = `RR${Array.from({ length: 8 }, () => alphabet[crypto.randomInt(alphabet.length)]!).join('')}`;
  const ord = await pool.query<{ id: number }>(
    `INSERT INTO orders (code, user_id, race_day_id, status, currency, total_minor, add_ons_minor, tax_rate_bps, locale, expires_at)
     VALUES ($1, $2, $3, 'paid', 'JPY', 1234567, 2000, 1000, 'ja', now() + interval '1 hour') RETURNING id`,
    [code, userId, row.id],
  );
  const ordId = ord.rows[0]!.id;
  try {
    await pool.query(`INSERT INTO order_items (order_id, race_day_id, stand_id, seat_id, price_minor, currency) VALUES ($1, $2, $3, $4, 1232567, 'JPY')`, [ordId, row.id, row.stand_id, row.seat_id]);
    await pool.query(`INSERT INTO order_add_ons (order_id, race_day_add_on_id, quantity, unit_minor, currency) VALUES ($1, $2, 1, 2000, 'JPY')`, [ordId, row.addon_id]);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/ja/orders/${code}`);
    await assertNoOverflow(page, 'ja-order-390-long-jpy');
    const totalBox = await page.getByTestId('order-total-amount').boundingBox();
    const addonBox = await page.locator('section[aria-labelledby="order-summary-heading"] ul li span').last().boundingBox();
    expect(Math.abs((totalBox!.x + totalBox!.width) - (addonBox!.x + addonBox!.width))).toBeLessThanOrEqual(2);
    await page.screenshot({ path: shot('order-ja-390-long-jpy.png'), fullPage: true });
  } finally {
    await pool.query('DELETE FROM order_add_ons WHERE order_id = $1', [ordId]);
    await pool.query('DELETE FROM order_items WHERE order_id = $1', [ordId]);
    await pool.query('DELETE FROM orders WHERE id = $1', [ordId]);
  }
}

test('full purchase flow via keyboard with locale switches, unified invoice, and >=16px stub', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const { pool } = await openPayDb();
  try {
    await createVerifiedUserViaAuth(page, pool, { locale: 'en', prefix: 'polish-kb' });
    const daySlug = await findFreeUsdMainDay(pool);
    const checkoutCode = await runSeatAndCheckoutChecks(page, daySlug);
    await runGatewayOrderAndTicketsChecks(page, checkoutCode);
    expect(errors).toEqual([]);
  } finally {
    await pool.end();
  }
});

async function checkStandDiagramAndMobileZoom(page: Page, ovalSlug: string): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/race-days/${ovalSlug}`);
  await page.waitForFunction(() => document.documentElement.dataset.motionReady === '1');
  const caption = page.getByTestId('stand-diagram-caption');
  await expect(caption).not.toHaveAttribute('aria-live');
  await page.locator('#stand-finish').scrollIntoViewIfNeeded();
  await page.locator('#stand-finish').hover();
  await expect(caption).toHaveAttribute('data-stand-code', 'finish');
  await page.screenshot({ path: shot('stand-diagram-oval-1440.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => window.innerWidth === 390);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await page.screenshot({ path: shot('stand-diagram-oval-390.png'), animations: 'disabled' });

  // Tabbing to Compare checkbox keeps stand active in caption
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('#stand-main input[type="checkbox"]').focus();
  await expect(caption).toHaveAttribute('data-stand-code', 'main');

  // Stand filter "Covered only" hides Bend so Bend cannot remain highlighted
  await page.getByLabel('Covered only').check();
  await expect(page.locator('#stand-bend')).toHaveCount(0);
  await expect(caption).not.toHaveAttribute('data-stand-code', 'bend');
  await page.getByRole('button', { name: 'Clear filters' }).click();

  // Reduced motion disables scroll-sync without hiding content
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => { document.documentElement.dataset.motion = 'off'; });
  await expect(page.locator('.rr-stand-stage')).not.toHaveAttribute('data-scroll-stand');
  await expect(caption).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => { delete document.documentElement.dataset.motion; });

  // 390px mobile seat map zoomed block shows left & right row labels without overflow
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/race-days/${ovalSlug}?stand=main#stand-main`);
  await page.waitForFunction(() => document.documentElement.dataset.motionReady === '1');
  await expect.poll(() => page.locator('svg[role="group"][data-track-shape]').getAttribute('viewBox')).not.toBe('0 0 678 398');
  expect(await page.locator('[data-row-label="E"]').count()).toBeGreaterThanOrEqual(2);
  await assertNoOverflow(page, 'seatmap-en-390-zoomed');
  await page.locator('[data-testid="seat-map-frame"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: shot('seatmap-en-390-zoomed.png') });
}

test('stand diagram caption, oval/Obihiro/Nakayama, reduced motion, and 390px long JPY order', async ({ page }) => {
  test.setTimeout(180_000);
  const { pool } = await openPayDb();
  try {
    const user = await createVerifiedUserViaAuth(page, pool, { locale: 'ja', prefix: 'polish-jpy' });
    await checkLongJpyOrder(page, pool, user.id);
    const ovalSlug = await findOvalUsdDay(pool);
    await checkStandDiagramAndMobileZoom(page, ovalSlug);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/ja/race-days/obihiro-2027-12-29');
    await expect(page.getByTestId('stand-diagram-caption')).toBeVisible();
    await assertCleanA11y(page, 'obihiro-ja-1440');
    await page.screenshot({ path: shot('stand-diagram-obihiro-1440.png') });

    await page.goto('/ja/race-days/nakayama-2027-12-26');
    await expect(page.getByTestId('stand-diagram-caption')).toBeVisible();
    await assertCleanA11y(page, 'nakayama-ja-1440');
    await page.screenshot({ path: shot('stand-diagram-nakayama-1440.png') });

    await page.setViewportSize({ width: 320, height: 800 });
    await page.evaluate(() => { document.documentElement.dataset.size = 'largest'; });
    await page.goto(`/vi/race-days/${ovalSlug}`);
    await assertNoOverflow(page, 'race-day-vi-320-largest');
  } finally {
    await pool.end();
  }
});
