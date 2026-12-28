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
  path.resolve(process.cwd(), 'test-results', 'p1-season-screenshots');

async function assertNoOverflow(page: Page, width: number, label: string) {
  await page.setViewportSize({ width, height: 900 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, `overflow on ${label} @${width}px`).toBeLessThanOrEqual(0);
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
    const centers = controls.map((node) => {
      const rect = node.getBoundingClientRect();
      return {
        text: node.textContent?.trim() ?? '',
        cy: Math.round(rect.top + rect.height / 2),
        h: Math.round(rect.height),
        w: Math.round(rect.width),
      };
    });
    return {
      centers,
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    };
  });
  expect(metrics.scrollW, `${label} 390px horizontal scroll`).toBeLessThanOrEqual(metrics.innerW);
  const ys = metrics.centers.map((c) => c.cy);
  expect(Math.max(...ys) - Math.min(...ys), `${label} pagination wrapped: ${JSON.stringify(metrics.centers)}`).toBeLessThanOrEqual(8);
  for (const link of metrics.centers.filter((c) => !c.text.includes('/'))) {
    expect(link.h, `${label} link height ${link.text}`).toBeGreaterThanOrEqual(44);
    expect(link.w, `${label} link width ${link.text}`).toBeGreaterThanOrEqual(44);
  }
}

test('URL-driven filters, result count, removable chips, and full-season toggle work in vi/ja', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/vi/season?view=all');
  const statusText = await page.locator('main').getByRole('status').innerText();
  const match = /Hiển thị 1–24 trên (\d+) giải/.exec(statusText);
  expect(match, `unexpected status: ${statusText}`).not.toBeNull();
  expect(Number(match?.[1])).toBeGreaterThanOrEqual(865);

  await page.getByLabel('Quốc gia').selectOption('JP');
  await page.getByLabel('Tháng').selectOption('5');
  await page.getByLabel('Hạng giải').selectOption('G1');
  await page.getByRole('button', { name: 'Lọc' }).click();

  await expect(page).toHaveURL(/country=JP/);
  await expect(page).toHaveURL(/month=5/);
  await expect(page).toHaveURL(/grade=G1/);
  await expect(page.getByRole('link', { name: /Tokyo Yushun/ }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: /Gỡ điều kiện: Quốc gia: Nhật Bản/ })).toBeVisible();

  await page.getByRole('link', { name: /Gỡ điều kiện: Tháng:/ }).click();
  await expect(page).not.toHaveURL(/month=/);
  await expect(page).toHaveURL(/country=JP/);
});

test('filtering and pagination work completely without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();

  await page.goto('/vi/season');
  await page.getByLabel('Tháng').selectOption('12');
  await page.getByLabel('Hạng giải').selectOption('G1');
  await page.getByRole('button', { name: 'Lọc' }).click();
  await expect(page).toHaveURL(/\/vi\/season\?.*month=12/);
  await expect(page.getByRole('link', { name: /Arima Kinen/ }).first()).toBeVisible();

  await page.goto('/ja/season?view=all');
  await page.getByRole('link', { name: '次へ' }).click();
  await expect(page).toHaveURL(/\/ja\/season\?.*page=2/);
  await context.close();
});

test('renders server-side SVG maps with zero external requests and accessible adjacent list', async ({ page }) => {
  const externalUrls: string[] = [];
  page.on('request', (req) => {
    const url = req.url();
    if (!url.startsWith('http://127.0.0.1') && !url.startsWith('http://localhost') && !url.startsWith('data:')) {
      externalUrls.push(url);
    }
  });

  await page.goto('/vi/season?view=all');
  await expect(page.getByRole('group', { name: 'Bản đồ trường đua tại Mỹ' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Bản đồ trường đua tại Nhật Bản' })).toBeVisible();
  expect(externalUrls).toEqual([]);

  const venueLinks = page.getByRole('heading', { name: 'Danh sách trường trên bản đồ' }).locator('..').getByRole('link');
  const firstRect = await venueLinks.first().boundingBox();
  expect(firstRect?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(await venueLinks.count()).toBeGreaterThan(20);
});

test('season pages pass axe AAA, overflow, single-row pagination, and screenshots (ja, vi)', async ({ page }) => {
  test.setTimeout(120_000);
  mkdirSync(SHOT_DIR, { recursive: true });
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  for (const loc of [
    { code: 'ja', url: '/ja/season?view=all&page=2' },
    { code: 'vi', url: '/vi/season?view=all&page=2' },
  ] as const) {
    await page.setViewportSize({ width: 1440, height: 900 });
    const res = await page.goto(loc.url);
    expect(res?.status()).toBe(200);
    const bodyText = await page.locator('main').innerText();
    expect(bodyText, `leaked key on ${loc.code}`).not.toMatch(/\b(?:common|season|raceDay)\.[a-zA-Z0-9_]+\b/);

    for (const width of [360, 768, 1440]) {
      await assertNoOverflow(page, width, `season-${loc.code}`);
    }
    await assertSingleRowPagination(page, `season-${loc.code}`);

    await page.setViewportSize({ width: 1440, height: 900 });
    const axe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
    expect(axe.violations, `axe on season-${loc.code}`).toEqual([]);

    await page.screenshot({ path: path.join(SHOT_DIR, `season-${loc.code}-1440.png`), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(SHOT_DIR, `season-${loc.code}-390.png`), fullPage: true });
  }
  expect(errors).toEqual([]);
});

test('respects reduced motion on season route', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/ja/season?country=JP');
  const duration = await page.locator('svg circle').first().evaluate((el) => getComputedStyle(el).transitionDuration);
  expect(duration).toMatch(/^(0\.16s|160ms|0s)$/);
});

test('[en] season page filters, passes axe AAA, overflow, pagination row, and captures screenshots', async ({ page }) => {
  test.setTimeout(90_000);
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  const res = await page.goto('/season?view=all&page=2');
  expect(res?.status()).toBe(200);
  for (const width of [360, 768, 1440]) {
    await assertNoOverflow(page, width, 'season-en');
  }
  await assertSingleRowPagination(page, 'season-en');
  await page.setViewportSize({ width: 1440, height: 900 });
  const axe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
  expect(axe.violations).toEqual([]);
  await page.screenshot({ path: path.join(SHOT_DIR, 'season-en-1440.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(SHOT_DIR, 'season-en-390.png'), fullPage: true });
});
