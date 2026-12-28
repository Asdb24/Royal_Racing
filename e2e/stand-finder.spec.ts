import { mkdirSync } from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import {
  AXE_TAGS,
  clickHoldAndWaitBar,
  createVerifiedSession,
  randomCreds,
  resetDayOrders,
  selectSeatOnMap,
  selectStand,
  waitHydrated,
} from './seats-fixture';

const DAY_SLUG = 'churchill-downs-2027-05-01';
const SHOT_DIR = path.resolve(process.cwd(), '../reports/p3-seats-flow');

test.beforeEach(async () => {
  await resetDayOrders(DAY_SLUG);
});

test('stand finder filters sync to URL, compare up to 3 stands, and Choose for me handles match and no-match', async ({ browser }) => {
  mkdirSync(SHOT_DIR, { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await createVerifiedSession(ctx, randomCreds('sf'));
  await page.goto(`/race-days/${DAY_SLUG}`);
  await waitHydrated(page);

  await page.getByLabel('Max price', { exact: true }).selectOption('12000');
  await page.getByLabel('Covered only').check();
  await page.getByLabel('Finish-line view').check();
  await page.getByLabel('Available only').check();
  await page.getByLabel('Wheelchair available').check();
  await expect(page).toHaveURL(/maxPrice=12000/);
  await expect(page).toHaveURL(/covered=1/);
  await expect(page).toHaveURL(/finish=1/);
  await expect(page).toHaveURL(/available=1/);
  await expect(page).toHaveURL(/wc=1/);
  await expect(page.locator('#stand-main')).toHaveCount(0);
  await expect(page.locator('#stand-bend')).toHaveCount(0);

  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByLabel('Compare Bend stand').check();
  await page.getByLabel('Compare Main stand').check();
  await page.getByLabel('Compare Finish stand').check();
  const compare = page.getByTestId('stand-compare');
  await expect(compare).toContainText('3/3');
  await expect(page.getByLabel('Compare Standing')).toBeDisabled();
  await compare.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(SHOT_DIR, 'en-1440-compare.png'), fullPage: false });

  // Choose for me: 2 guests, $100 budget -> Bend stand contiguous pair
  const best = page.getByTestId('best-seats-picker');
  await best.getByLabel('Max price per seat').selectOption('10000');
  await best.getByRole('button', { name: 'Find and hold seats' }).click();
  await expect(best.locator('[role="status"]')).toContainText(/bend/i, { timeout: 15_000 });
  await expect(page.getByTestId('hold-bar')).toBeVisible();

  // No-match suggestion
  await best.getByLabel('Stand').selectOption('finish');
  await best.getByLabel('Max price per seat').selectOption('10000');
  await best.getByRole('button', { name: 'Find and hold seats' }).click();
  await expect(best.locator('[role="alert"]')).toContainText(/No group of 2 seats/);
  await expect(best.locator('[role="alert"]')).toContainText(/reducing your group size|increasing your budget/);
  await ctx.close();
});

test('seat map visual fixes: Track inside band, selected wheelchair check, single top border, reduced-motion SVG transforms', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`/race-days/${DAY_SLUG}?stand=finish`);
  await waitHydrated(page);

  const trackLabelBox = await page.getByTestId('seat-map-track-label').boundingBox();
  const trackBandBox = await page.getByTestId('seat-map-track-band').boundingBox();
  expect(trackLabelBox && trackBandBox).toBeTruthy();
  expect(trackLabelBox!.y).toBeGreaterThanOrEqual(trackBandBox!.y - 1);
  expect(trackLabelBox!.y + trackLabelBox!.height).toBeLessThanOrEqual(trackBandBox!.y + trackBandBox!.height + 1);

  const borderBottom = await page.getByTestId('seat-map-frame').evaluate((el) => getComputedStyle(el).borderBottomWidth);
  expect(borderBottom).toBe('0px');

  await selectSeatOnMap(page, 'A1');
  expect(await page.locator('[data-seat-key="A1"] [data-glyph="check"]').count()).toBe(1);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  const a1BoxReduced = await page.locator('[data-seat-key="A1"]').boundingBox();
  const i20BoxReduced = await page.locator('[data-seat-key="I20"]').boundingBox();
  expect(a1BoxReduced && i20BoxReduced && i20BoxReduced.x - a1BoxReduced.x > 300).toBe(true);
  expect(a1BoxReduced && i20BoxReduced && i20BoxReduced.y - a1BoxReduced.y > 150).toBe(true);
  await ctx.close();
});

test('Obihiro Ban\'ei 200m straight and Meadowlands Harness show correct diagrams, views, and copy', async ({ page }) => {
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/ja/race-days/obihiro-2027-01-02?stand=main');
  await waitHydrated(page);
  await expect(page.locator('#stands-heading')).toBeVisible();
  await expect(page.locator('#stand-main').getByText('第2障害メインスタンド', { exact: true })).toBeVisible();
  await expect(page.locator('svg[data-track-shape="straight"]:visible').first()).toBeVisible();
  await expect(page.locator('svg[data-discipline="banei"]:visible').first()).toBeVisible();
  await expect(page.getByTestId('view-banei-hills').locator('visible=true').first()).toBeVisible();
  await page.screenshot({ path: path.join(SHOT_DIR, 'ja-1440-obihiro-banei.png'), fullPage: true });

  await page.goto('/vi/race-days/meadowlands-2027-07-03?stand=finish');
  await waitHydrated(page);
  await expect(page.locator('svg[data-discipline="harness"]:visible').first()).toBeVisible();
  await expect(page.getByText(/xe ngựa/).first()).toBeVisible();
  await page.screenshot({ path: path.join(SHOT_DIR, 'vi-1440-meadowlands-harness.png'), fullPage: true });
});

test('axe AAA clean on 3 locales x 390/1440 x normal/high contrast', async ({ browser }) => {
  test.setTimeout(180_000);
  mkdirSync(SHOT_DIR, { recursive: true });
  const locales = [
    { prefix: '', name: 'en' },
    { prefix: '/ja', name: 'ja' },
    { prefix: '/vi', name: 'vi' },
  ] as const;
  const consoleErrors: string[] = [];
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push(String(e)));

  for (const loc of locales) {
    for (const vp of [{ width: 390, height: 844 }, { width: 1440, height: 900 }] as const) {
      await page.setViewportSize(vp);
      for (const contrast of ['normal', 'high'] as const) {
        await page.goto(`${loc.prefix}/race-days/${DAY_SLUG}?stand=finish`);
        await waitHydrated(page);
        if (contrast === 'high') {
          await page.evaluate(() => { document.documentElement.dataset.contrast = 'high'; });
        }
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, `overflow ${loc.name} ${vp.width} ${contrast}`).toBeLessThanOrEqual(0);
        const axe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
        expect(axe.violations, `axe ${loc.name} ${vp.width} ${contrast}`).toEqual([]);
        if (contrast === 'normal') {
          await page.screenshot({ path: path.join(SHOT_DIR, `${loc.name}-${vp.width}-seats.png`), fullPage: false });
        }
      }
    }
  }
  expect(consoleErrors).toEqual([]);
  await ctx.close();
});

test('320px Largest reflow, HoldBar 2.4.12 on 1440 and 390, and hidden on /admin & /pay', async ({ browser }) => {
  test.setTimeout(90_000);
  mkdirSync(SHOT_DIR, { recursive: true });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await createVerifiedSession(ctx, randomCreds('reflow'));

  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(`/vi/race-days/${DAY_SLUG}?stand=finish`);
  await waitHydrated(page);
  await page.evaluate(() => { document.documentElement.dataset.size = 'largest'; });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, '320px largest overflow').toBeLessThanOrEqual(0);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/race-days/${DAY_SLUG}?stand=finish`);
  await waitHydrated(page);
  await page.locator('#seat-selection').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(SHOT_DIR, 'en-1440-seatmap.png'), fullPage: false });

  await selectStand(page, 'finish');
  await selectSeatOnMap(page, 'E9');
  const code = await clickHoldAndWaitBar(page);
  const barBox = await page.getByTestId('hold-bar').boundingBox();
  const focusBtn = page.getByRole('button', { name: 'Refresh now' });
  await focusBtn.focus();
  await focusBtn.scrollIntoViewIfNeeded();
  const btnBox = await focusBtn.boundingBox();
  expect(barBox && btnBox && btnBox.y + btnBox.height <= barBox.y + 1).toBe(true);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  const barBox390 = await page.getByTestId('hold-bar').boundingBox();
  await focusBtn.focus();
  await focusBtn.scrollIntoViewIfNeeded();
  const btnBox390 = await focusBtn.boundingBox();
  expect(barBox390 && btnBox390 && btnBox390.y + btnBox390.height <= barBox390.y + 1).toBe(true);
  await page.screenshot({ path: path.join(SHOT_DIR, 'en-390-holdbar.png'), fullPage: false });

  await page.goto('/admin');
  await expect(page.getByTestId('hold-bar')).toHaveCount(0);
  await page.goto(`/pay/${code}`);
  await expect(page.getByTestId('hold-bar')).toHaveCount(0);
  await ctx.close();
});
