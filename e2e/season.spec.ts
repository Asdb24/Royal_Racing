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

async function assertNoOverflow(page: Page, width: number, label: string) {
  await page.setViewportSize({ width, height: 900 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, `overflow on ${label} @${width}px`).toBeLessThanOrEqual(0);
}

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
      if (!el) continue;
      if (el.closest('svg, .sr-only, [aria-hidden="true"]')) continue;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const size = Number.parseFloat(style.fontSize);
      if (size < 15.9) {
        found.push(`${size.toFixed(1)}px: ${text.slice(0, 40)} (${el.tagName})`);
      }
    }
    return [...new Set(found)].slice(0, 15);
  });
  expect(violations, `font < 16px on ${label}: ${violations.join('; ')}`).toEqual([]);
}

async function assertSingleRowPagination(page: Page, label: string) {
  await page.setViewportSize({ width: 390, height: 844 });
  const nav = page.locator('main nav[aria-label]').last();
  await expect(nav).toBeVisible();
  const metrics = await nav.evaluate((el) => {
    const controls = [...el.querySelectorAll('a, span')].filter((node) => {
      if (!(node instanceof HTMLElement)) return false;
      if (node.getAttribute('aria-hidden') === 'true') return false;
      const rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && (node.textContent?.trim().length ?? 0) > 0;
    });
    return {
      centers: controls.map((node) => {
        const rect = node.getBoundingClientRect();
        return { text: node.textContent?.trim() ?? '', cy: Math.round(rect.top + rect.height / 2), h: Math.round(rect.height), w: Math.round(rect.width) };
      }),
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    };
  });
  expect(metrics.scrollW, `${label} 390px horizontal scroll`).toBeLessThanOrEqual(metrics.innerW);
  const ys = metrics.centers.map((c) => c.cy);
  expect(Math.max(...ys) - Math.min(...ys), `${label} pagination wrapped`).toBeLessThanOrEqual(8);
  for (const link of metrics.centers.filter((c) => !c.text.includes('/'))) {
    expect(link.h).toBeGreaterThanOrEqual(44);
    expect(link.w).toBeGreaterThanOrEqual(44);
  }
}

test('separates 2027 and 2028 seasons, toggles Upcoming vs All dates, and shows Biggest race days', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/vi/season');
  const statusText = await page.locator('main').getByRole('status').innerText();
  expect(statusText).not.toMatch(/1730|1\.730/);
  await expect(page.getByRole('navigation', { name: 'Chọn mùa giải' }).getByRole('link', { name: '2027', exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('navigation', { name: 'Chọn mùa giải' }).getByRole('link', { name: /2028.*Dự kiến/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Các ngày đua lớn nhất' })).toBeVisible();
  const highlights = page.locator('section[aria-labelledby="biggest-race-days-heading"]').getByRole('link');
  expect(await highlights.count()).toBe(5);
  const highlightText = await page.locator('section[aria-labelledby="biggest-race-days-heading"]').innerText();
  expect(highlightText).not.toMatch(/[\u3040-\u30FF\u4E00-\u9FFF]/);
  expect(highlightText).toMatch(/Mỹ/);
  expect(highlightText).toMatch(/Nhật Bản/);

  // First race day visible at 1440x900 without scrolling
  const firstCta = page.getByRole('link', { name: /^Xem ngày đua/ }).first();
  const firstBox = await firstCta.boundingBox();
  expect(firstBox, 'first race day CTA visible').not.toBeNull();
  expect(firstBox!.y, `first race day too low (${firstBox!.y}px)`).toBeLessThan(900);

  const seasonNav = page.getByRole('navigation', { name: 'Chọn mùa giải' });
  await Promise.all([
    page.waitForURL(/season=2028/),
    seasonNav.getByRole('link', { name: /2028/ }).click(),
  ]);
  await expect(page.getByText(/chỉ là lịch dự kiến/)).toBeVisible();

  await Promise.all([
    page.waitForURL(/view=all/),
    page.getByRole('link', { name: 'Tất cả ngày' }).click(),
  ]);
});

test('mobile keeps map and filters collapsed while first race day appears quickly', async ({ page }) => {
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/vi/season');
  await assertNoOverflow(page, 390, 'season-vi-390');
  await assertMinFontSize16(page, 'season-vi-390');

  const mapDetails = page.locator('details').filter({ hasText: 'Tìm theo bản đồ' }).first();
  const filterDetails = page.locator('details').filter({ hasText: 'Bộ lọc' }).first();
  expect(await mapDetails.getAttribute('open')).toBeNull();
  expect(await filterDetails.getAttribute('open')).toBeNull();

  const firstRaceHeading = page.locator('section[aria-labelledby="season-list-heading"] h3').first();
  const box = await firstRaceHeading.boundingBox();
  expect(box, 'first month heading visible').not.toBeNull();
  expect(box!.y, `mobile list pushed too far down (${box!.y}px)`).toBeLessThan(1050);

  await page.screenshot({ path: path.join(SHOT_DIR, 'season-vi-390.png'), fullPage: true });

  await filterDetails.locator('summary').click();
  await page.getByLabel('Quốc gia').selectOption('JP');
  await page.getByLabel('Tháng').selectOption('5');
  await page.getByLabel('Hạng giải').selectOption('G1');
  await page.getByRole('button', { name: 'Lọc' }).click();
  await expect(page).toHaveURL(/country=JP/);
  await expect(page.locator('details').filter({ hasText: 'Bộ lọc (3)' }).first()).toBeVisible();
});

test('Local races grade filter and discipline filter work without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto('/season');
  await page.getByLabel('Grade').selectOption('ungraded');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page).toHaveURL(/grade=ungraded/);
  await expect(page.getByText('Grade: Local races').first()).toBeVisible();

  await page.goto('/vi/season');
  await page.getByLabel('Hình thức đua').selectOption('banei');
  await page.getByRole('button', { name: 'Lọc' }).click();
  await expect(page).toHaveURL(/discipline=banei/);
  await expect(page.locator('section[aria-labelledby="season-list-heading"]').getByText("Ban'ei").first()).toBeVisible();
  await expect(page.locator('section[aria-labelledby="season-list-heading"]').getByText('BG1').first()).toBeVisible();
  await context.close();
});

test('filters, pagination, and disclosures work without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto('/vi/season');
  await page.getByLabel('Tháng').selectOption('12');
  await page.getByLabel('Hạng giải').selectOption('G1');
  await page.getByRole('button', { name: 'Lọc' }).click();
  await expect(page).toHaveURL(/month=12/);
  await expect(page.getByText('Arima Kinen').first()).toBeVisible();

  await page.goto('/ja/season?view=all');
  await page.getByRole('link', { name: '次へ' }).click();
  await expect(page).toHaveURL(/page=2/);
  await context.close();
});

test('SVG maps hide empty US insets, make zero external requests, and stay accessible', async ({ page }) => {
  const externalUrls: string[] = [];
  page.on('request', (req) => {
    const url = req.url();
    if (!url.startsWith('http://127.0.0.1') && !url.startsWith('http://localhost') && !url.startsWith('data:')) {
      externalUrls.push(url);
    }
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/vi/season?view=all');
  const usMap = page.getByRole('group', { name: 'Bản đồ trường đua tại Mỹ' });
  await expect(usMap).toBeVisible();
  const mapText = await usMap.textContent();
  expect(mapText).not.toContain('Alaska');
  expect(mapText).not.toContain('Hawaii');
  expect(mapText).not.toContain('Puerto Rico');
  expect(externalUrls).toEqual([]);
});

test('ja G1 view and vi pagination pass axe AAA, 16px floor, overflow, and screenshots', async ({ page }) => {
  test.setTimeout(120_000);
  mkdirSync(SHOT_DIR, { recursive: true });
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  expect((await page.goto('/ja/season?country=JP&grade=G1'))?.status()).toBe(200);
  await assertNoOverflow(page, 1440, 'season-ja-g1');
  await assertMinFontSize16(page, 'season-ja-g1');
  expect((await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze()).violations).toEqual([]);
  await page.screenshot({ path: path.join(SHOT_DIR, 'season-ja-jp-g1-1440.png'), fullPage: true });

  await page.goto('/vi/season?view=all&page=2');
  for (const width of [360, 768, 1440]) {
    await assertNoOverflow(page, width, 'season-vi');
  }
  await assertSingleRowPagination(page, 'season-vi');
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze()).violations).toEqual([]);
  expect(errors).toEqual([]);
});

test('[en] season page, empty search, and screenshots pass axe AAA and round-2 rules', async ({ page }) => {
  test.setTimeout(120_000);
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  expect((await page.goto('/season'))?.status()).toBe(200);
  const statusText = await page.locator('main').getByRole('status').innerText();
  expect(statusText).not.toContain('1730');
  await assertNoOverflow(page, 1440, 'season-en');
  await assertMinFontSize16(page, 'season-en-1440');
  const firstBox = await page.getByRole('link', { name: /^View race day/ }).first().boundingBox();
  expect(firstBox!.y).toBeLessThan(900);
  expect((await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze()).violations).toEqual([]);
  await page.screenshot({ path: path.join(SHOT_DIR, 'season-en-1440.png'), fullPage: true });

  await page.goto('/season?q=zzzz');
  await expect(page.getByRole('heading', { name: 'No matching races' })).toBeVisible();
  await assertMinFontSize16(page, 'season-en-empty');
  await page.screenshot({ path: path.join(SHOT_DIR, 'season-en-empty-1440.png'), fullPage: true });
});

test('[en] discipline filter screenshots (gallop, harness, banei) at 1440 and 390 pass axe AAA', async ({ page }) => {
  test.setTimeout(120_000);
  mkdirSync(SHOT_DIR, { recursive: true });
  for (const discipline of ['gallop', 'harness', 'banei'] as const) {
    await page.setViewportSize({ width: 1440, height: 900 });
    expect((await page.goto(`/season?discipline=${discipline}`))?.status()).toBe(200);
    await assertNoOverflow(page, 1440, `season-${discipline}-1440`);
    await assertMinFontSize16(page, `season-${discipline}-1440`);
    expect((await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze()).violations).toEqual([]);
    await page.screenshot({ path: path.join(SHOT_DIR, `season-${discipline}-1440.png`), fullPage: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await assertNoOverflow(page, 390, `season-${discipline}-390`);
    await page.screenshot({ path: path.join(SHOT_DIR, `season-${discipline}-390.png`), fullPage: true });
  }
});
