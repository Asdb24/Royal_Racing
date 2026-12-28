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

const SCREENSHOT_DIR =
  process.env.SCREENSHOT_DIR ||
  path.resolve(process.cwd(), 'test-results', 'catalog-screenshots');

const TARGET_PAGES = [
  { slug: 'venues', en: '/venues', ja: '/ja/venues', vi: '/vi/venues' },
  { slug: 'venue-tokyo', en: '/venues/tokyo', ja: '/ja/venues/tokyo', vi: '/vi/venues/tokyo' },
  { slug: 'horses', en: '/horses', ja: '/ja/horses', vi: '/vi/horses' },
  { slug: 'horse-deep-impact', en: '/horses/deep-impact', ja: '/ja/horses/deep-impact', vi: '/vi/horses/deep-impact' },
  { slug: 'jockeys', en: '/jockeys', ja: '/ja/jockeys', vi: '/vi/jockeys' },
  { slug: 'jockey-yutaka-take', en: '/jockeys/yutaka-take', ja: '/ja/jockeys/yutaka-take', vi: '/vi/jockeys/yutaka-take' },
] as const;

async function auditPageAtLocale(page: Page, url: string, slug: string, locale: 'en' | 'ja' | 'vi') {
  await page.setViewportSize({ width: 1440, height: 900 });
  const res = await page.goto(url);
  expect(res?.status(), url).toBe(200);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  const text = await page.locator('main').innerText();
  expect(text, `leaked key on ${url}`).not.toMatch(/\b(?:common|courses|horses|jockeys)\.[a-zA-Z0-9_]+\b/);

  for (const width of [360, 768, 1440] as const) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `overflow ${url} @${width}`).toBeLessThanOrEqual(0);
    const smallTargets = await page
      .locator('main a, main button, main summary, main select, main input[type="search"]')
      .evaluateAll((els) =>
        els
          .filter((el) => el.checkVisibility())
          .map((el) => {
            const rect = el.getBoundingClientRect();
            return { label: el.textContent?.trim().slice(0, 40) ?? el.tagName, w: Math.round(rect.width), h: Math.round(rect.height) };
          })
          .filter((item) => item.w < 44 || item.h < 44),
      );
    expect(smallTargets, `small targets on ${url} @${width}`).toEqual([]);
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  const axe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
  expect(axe.violations, `axe violations on ${url}`).toEqual([]);

  await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${slug}-${locale}-1440.png`), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${slug}-${locale}-390.png`), fullPage: true });
}

test('catalog pages pass AAA, target-size, reflow, and capture screenshots', async ({ page }) => {
  test.setTimeout(180_000);
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  for (const target of TARGET_PAGES) {
    for (const locale of ['en', 'ja', 'vi'] as const) {
      await auditPageAtLocale(page, target[locale], target.slug, locale);
    }
  }
  expect(consoleErrors).toEqual([]);
});

test('high contrast mode and keyboard interactions pass axe AAA', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/venues/tokyo');

  const summary = page.locator('.rr-timeline details summary').first();
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.rr-timeline details').first()).toHaveAttribute('open', '');

  const termBtn = page.getByRole('button', { name: /Explain/ }).first();
  await termBtn.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[popover="auto"]:popover-open')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[popover="auto"]:popover-open')).toHaveCount(0);

  await page.getByText('High contrast').click();
  await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
  const axe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
  expect(axe.violations).toEqual([]);
});
