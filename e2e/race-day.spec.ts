import { mkdirSync } from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const AXE_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag2aaa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
  'best-practice',
] as const;

const SHOT_DIR =
  process.env.SCREENSHOT_DIR ||
  path.resolve(process.cwd(), 'test-results', 'p1-season-2-screenshots');

async function assertMinFontSize16(page: Page, label: string) {
  const violations = await page.evaluate(() => {
    const main = document.querySelector('main');
    if (!main) return ['missing main'];
    const found: string[] = [];
    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const text = node.textContent?.trim() ?? '';
      if (!text) continue;
      const el = node.parentElement;
      if (!el || el.closest('svg, .sr-only, [aria-hidden="true"]')) continue;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const size = Number.parseFloat(style.fontSize);
      if (size < 15.9) found.push(`${size.toFixed(1)}px: ${text.slice(0, 40)} (${el.tagName})`);
    }
    return [...new Set(found)].slice(0, 15);
  });
  expect(violations, `font < 16px on ${label}: ${violations.join('; ')}`).toEqual([]);
}

test('Churchill Downs Derby Day promotes main race, uses single StandPicker, formats metadata cleanly, and passes 16px floor', async ({ page }) => {
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/vi/race-days/churchill-downs-2027-05-01');

  await expect(page.getByRole('heading', { level: 1 })).toContainText('Kentucky Derby');
  await expect(page.getByText('05:57, 02/05')).toBeVisible();
  await expect(page.getByText(/Mở bán khi có tài khoản/)).toHaveCount(0);
  await expect(page.getByText(/America\/Kentucky\/Louisville/)).toHaveCount(0);
  await expect(page.getByText(/Giờ miền Đông \(EDT\)/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Mua|Buy|Thanh toán|Checkout/i })).toHaveCount(0);

  // Only one stand list (not duplicated below diagram)
  expect(await page.locator('#stand-main').count()).toBe(1);
  expect(await page.locator('main input[type="radio"][value="main"]').count()).toBe(1);
  expect(await page.locator('[id^="stand-"][data-stand-code]').count()).toBe(4);

  // Interactive bidirectional sync between stand row and diagram footprint
  const finishRadio = page.locator('#stand-finish input[type="radio"]');
  await expect(async () => {
    await finishRadio.click();
    await expect(finishRadio).toBeChecked({ timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await expect(page.locator('#stand-finish')).toHaveAttribute('data-selected', 'true');

  // Reverse sync: clicking SVG stand block updates row button and diagram selection
  await page.locator('svg a[href="#stand-main"]').click();
  await expect(page.locator('#stand-main input[type="radio"]')).toBeChecked();
  await expect(page.locator('#stand-main')).toHaveAttribute('data-selected', 'true');

  // Program table & headline order
  const scheduleHtml = await page.locator('section[aria-labelledby="schedule-heading"]').innerHTML();
  expect(scheduleHtml.indexOf('Kentucky Derby')).toBeLessThan(scheduleHtml.indexOf('American Turf Stakes'));
  expect(await page.locator('section[aria-labelledby="schedule-heading"] table thead').count()).toBe(1);

  const robots = await page.locator('meta[name="robots"]').getAttribute('content');
  expect(robots ?? '').toContain('noindex');

  await assertMinFontSize16(page, 'churchill-vi-1440');
  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await assertMinFontSize16(page, 'churchill-vi-390');
  await page.screenshot({ path: path.join(SHOT_DIR, 'race-day-churchill-vi-390.png'), fullPage: true });
});

test('Tokyo Derby Day, peak day, provisional day, Indiana, and DST days render accurately', async ({ page }) => {
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/ja/race-days/tokyo-2027-05-30');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('日本ダービー');
  await expect(page.getByText('発走予定')).toBeVisible();
  await expect(page.getByText(/日本標準時（JST）/)).toBeVisible();
  await assertMinFontSize16(page, 'tokyo-ja-1440');
  expect((await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze()).violations).toEqual([]);
  await page.screenshot({ path: path.join(SHOT_DIR, 'race-day-tokyo-ja-1440.png'), fullPage: true });

  await page.goto('/vi/race-days/belmont-park-2027-04-03');
  await expect(page.getByText('Dự kiến').first()).toBeVisible();

  await page.goto('/vi/race-days/horseshoe-indianapolis-2027-07-10');
  await expect(page.getByText(/Giờ miền Đông \(EDT\)/)).toBeVisible();

  await page.goto('/vi/race-days/santa-anita-2027-03-14');
  await expect(page.getByText(/PDT/).first()).toBeVisible();
});

test('unknown race day returns 404 and works without JavaScript', async ({ browser, page }) => {
  expect((await page.goto('/ja/race-days/khong-co'))?.status()).toBe(404);
  expect((await page.goto('/vi/race-days/khong-co'))?.status()).toBe(404);

  const context = await browser.newContext({ javaScriptEnabled: false });
  const jsOff = await context.newPage();
  await jsOff.goto('/ja/race-days/tokyo-2027-05-30');
  await expect(jsOff.getByRole('heading', { level: 1 })).toContainText('日本ダービー');
  await expect(jsOff.locator('#stand-main')).toBeVisible();
  await context.close();
});

test('[en] Churchill Downs Derby Day passes round-2 rules, axe AAA, and captures 1440 screenshot', async ({ page }) => {
  test.setTimeout(90_000);
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  expect((await page.goto('/race-days/khong-co'))?.status()).toBe(404);
  await page.goto('/race-days/churchill-downs-2027-05-01');
  await expect(page.getByText('2,012 m (1 1/4 miles)')).toBeVisible();
  await expect(page.getByText('Eastern Time (EDT)')).toBeVisible();
  await expect(page.getByText('America/Kentucky/Louisville')).toHaveCount(0);
  await expect(page.getByText('Organiser: US')).toHaveCount(0);
  await expect(page.getByText('Tickets open once accounts are available')).toHaveCount(0);
  await expect(page.getByText('Demo estimate.')).toHaveCount(0);
  await assertMinFontSize16(page, 'churchill-en-1440');
  expect((await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze()).violations).toEqual([]);
  await page.screenshot({ path: path.join(SHOT_DIR, 'race-day-churchill-en-1440.png'), fullPage: true });
});

test('Obihiro, Meadowlands, and Kasamatsu race days render labels, track diagrams, and pass axe AAA', async ({ page }) => {
  test.setTimeout(120_000);
  mkdirSync(SHOT_DIR, { recursive: true });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/race-days/obihiro-2027-01-02');
  await expect(page.getByText('BG1').first()).toBeVisible();
  await expect(page.getByText("Ban'ei").first()).toBeVisible();
  await expect(page.getByText("200 m straight Ban'ei course with two hills")).toBeVisible();
  await expect(page.getByText('Track length')).toBeVisible();
  await assertMinFontSize16(page, 'obihiro-1440');
  expect((await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze()).violations).toEqual([]);
  await page.screenshot({ path: path.join(SHOT_DIR, 'race-day-obihiro-1440.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: path.join(SHOT_DIR, 'race-day-obihiro-390.png'), fullPage: true });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/race-days/meadowlands-2027-07-03');
  await expect(page.getByText('Harness').first()).toBeVisible();
  await expect(page.getByText(/^Grade /)).toHaveCount(0);
  await assertMinFontSize16(page, 'meadowlands-1440');
  expect((await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze()).violations).toEqual([]);
  await page.screenshot({ path: path.join(SHOT_DIR, 'race-day-meadowlands-1440.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: path.join(SHOT_DIR, 'race-day-meadowlands-390.png'), fullPage: true });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/race-days/kasamatsu-2027-05-27');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Oguri Cap Kinen');
  await expect(page.getByText(/^Grade /)).toHaveCount(0);
  await expect(page.getByText('Harness')).toHaveCount(0);
  await expect(page.getByText("Ban'ei")).toHaveCount(0);
  await assertMinFontSize16(page, 'kasamatsu-1440');
  expect((await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze()).violations).toEqual([]);
  await page.screenshot({ path: path.join(SHOT_DIR, 'race-day-kasamatsu-1440.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: path.join(SHOT_DIR, 'race-day-kasamatsu-390.png'), fullPage: true });
});
