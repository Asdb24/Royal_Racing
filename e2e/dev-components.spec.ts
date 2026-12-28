import { mkdirSync } from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.skip(process.env.E2E_DEV_MODE !== '1', 'Runs only in dev showcase mode');

const AXE_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag2aaa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
  'best-practice',
] as const;

const LOCALES = [
  { code: 'en', path: '/dev/components', heading: 'Shared UI components' },
  { code: 'ja', path: '/ja/dev/components', heading: '共通UIコンポーネント一覧' },
  { code: 'vi', path: '/vi/dev/components', heading: 'Thành phần giao diện dùng chung' },
] as const;

const SCREENSHOT_DIR =
  process.env.SCREENSHOT_DIR ||
  path.resolve(process.cwd(), 'test-results', 'dev-components-screenshots');

test('renders all shared components cleanly across locales and viewports with zero axe AAA violations', async ({
  page,
}) => {
  test.setTimeout(120_000);
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  for (const locale of LOCALES) {
    await page.setViewportSize({ width: 1440, height: 900 });
    const res = await page.goto(locale.path);
    expect(res?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1, name: locale.heading })).toBeVisible();

    const bodyText = (await page.locator('main').innerText()) ?? '';
    expect(bodyText, `leaked key on ${locale.code}`).not.toMatch(/\b(?:common|season|raceDay|courses|horses|jockeys)\.[a-zA-Z0-9_]+\b/);

    for (const width of [360, 768, 1440] as const) {
      await page.setViewportSize({ width, height: 900 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `horizontal overflow on ${locale.code} @${width}px`).toBeLessThanOrEqual(0);
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    const smallTargets = await page
      .locator('main a, main button, main select, main input[type="search"]')
      .evaluateAll((els) =>
        els
          .filter((el) => el.checkVisibility())
          .map((el) => {
            const rect = el.getBoundingClientRect();
            return {
              text: el.textContent?.trim() ?? el.getAttribute('aria-label') ?? el.tagName,
              w: Math.round(rect.width),
              h: Math.round(rect.height),
            };
          })
          .filter((item) => item.w < 44 || item.h < 44),
      );
    expect(smallTargets, `small targets on ${locale.code}`).toEqual([]);

    const axe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
    expect(axe.violations, `axe violations on ${locale.code}`).toEqual([]);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, `dev-components-${locale.code}-1440.png`),
      fullPage: true,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, `dev-components-${locale.code}-390.png`),
      fullPage: true,
    });
  }

  expect(consoleErrors).toEqual([]);
});

test('passes axe AAA in high-contrast mode and with Term popover open', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dev/components');

  const g1Button = page.getByRole('button', { name: 'Explain G1' });
  await g1Button.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'G1' })).toBeVisible();

  const openAxe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
  expect(openAxe.violations).toEqual([]);

  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'G1' })).toBeHidden();

  await page.getByText('High contrast').click();
  await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
  const hcAxe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
  expect(hcAxe.violations).toEqual([]);
});

test('Term popover, FilterForm GET, Pagination, and Course links work without JavaScript', async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();

  // Japanese locale checks prefix preservation on GET form submission
  await page.goto('/ja/dev/components');
  await page.getByRole('button', { name: 'G1の意味を表示' }).click();
  await expect(page.getByRole('region', { name: 'G1' })).toBeVisible();
  await page.getByRole('button', { name: '閉じる' }).click();
  await expect(page.getByRole('region', { name: 'G1' })).toBeHidden();

  await page.getByLabel('国').selectOption('JP');
  await page.getByLabel('検索').fill('Yushun');
  await page.getByRole('button', { name: '絞り込む' }).click();
  await expect(page).toHaveURL(/\/ja\/dev\/components\?.*country=JP.*q=Yushun/);

  // Vietnamese pagination link preserves prefix and filter params
  await page.goto('/vi/dev/components');
  await page.getByRole('link', { name: 'Trang 2' }).first().click();
  await expect(page).toHaveURL(/\/vi\/dev\/components\?country=JP&page=2/);

  await context.close();
});

test('handles malformed and unexpected query parameters safely', async ({ page }) => {
  const res = await page.goto(
    '/dev/components?country=XX&grade=G9&page=-999&q=%3Cscript%3Ealert(1)%3C%2Fscript%3E',
  );
  expect(res?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: 'Shared UI components' })).toBeVisible();
});

test('exposes semantic roles, aria-current, and respects reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/dev/components');

  await expect(page.getByRole('search', { name: 'Filters' })).toBeVisible();
  const firstPagination = page.getByRole('navigation', { name: 'First page (1 of 20)' });
  await expect(firstPagination).toBeVisible();
  await expect(firstPagination.getByRole('link', { name: 'Page 1' })).toHaveAttribute('aria-current', 'page');

  const firstStand = page.getByRole('link', { name: /Bend stand/ }).first();
  await expect(firstStand).toBeVisible();
  const sourceLink = page.getByRole('link', { name: /Source: jra\.go\.jp/ });
  await expect(sourceLink).toHaveAttribute('target', '_blank');
  await expect(sourceLink).toHaveAttribute('rel', 'noopener noreferrer');

  const transitionDuration = await page
    .getByRole('button', { name: 'Apply filters' })
    .evaluate((el) => getComputedStyle(el).transitionDuration);
  expect(transitionDuration).toMatch(/^(0\.16s|160ms|0s)$/);
});
