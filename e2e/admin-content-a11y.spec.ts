import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { grantAdminCli, randomAccount, signUpVerifyAndSignIn } from './admin-helpers';

const AXE_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag2aaa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
  'best-practice',
] as const;

const SCREENSHOT_DIR = process.env.ADMIN_SCREENSHOT_DIR || '';
test.describe.configure({ timeout: 240_000 });

test.beforeAll(() => {
  if (SCREENSHOT_DIR) fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
});

async function assertFontAndTargets(page: Page, label: string) {
  const smallTexts = await page.evaluate(() => {
    const main = document.querySelector('main');
    if (!main) return [];
    const out: Array<{ text: string; size: number }> = [];
    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const text = node.textContent?.trim() ?? '';
      if (!text) continue;
      const el = node.parentElement;
      if (!el || el.closest('.sr-only') || el.closest('details:not([open]) > :not(summary)')) continue;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const size = Number.parseFloat(style.fontSize);
      if (size < 16) out.push({ text: text.slice(0, 30), size });
    }
    return out;
  });
  expect(smallTexts, `fontSize >= 16 on ${label}`).toEqual([]);

  const smallTargets = await page.evaluate(() => {
    const els = [
      ...document.querySelectorAll(
        'main a, main button, main summary, main input:not([type="hidden"]):not([type="checkbox"]), main select',
      ),
    ];
    return els
      .filter((el) => !el.closest('details:not([open]) > :not(summary)'))
      .map((el) => ({
        text: (el.textContent || el.getAttribute('name') || '').trim().slice(0, 30),
        height: el.getBoundingClientRect().height,
        width: el.getBoundingClientRect().width,
      }))
      .filter((item) => item.width > 0 && item.height > 0 && item.height < 44);
  });
  expect(smallTargets, `target height >= 44 on ${label}`).toEqual([]);
}

async function runLocaleViewportA11y(page: Page, routes: string[]) {
  for (const prefix of ['', '/ja', '/vi'] as const) {
    const loc = prefix === '' ? 'en' : prefix.slice(1);
    for (const width of [320, 390, 1440] as const) {
      await page.setViewportSize({ width, height: 900 });
      for (const route of routes) {
        const fullPath = `${prefix}${route}`;
        await page.goto(fullPath);
        const axe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
        expect(axe.violations, `axe AAA on ${fullPath} (${width}px)`).toEqual([]);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          `no horizontal overflow on ${fullPath} (${width}px)`,
        ).toBe(true);
        await assertFontAndTargets(page, `${fullPath} (${width}px)`);

        if (SCREENSHOT_DIR && (width === 390 || width === 1440) && loc === 'en') {
          const safe = route.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `${loc}-${width}-${safe}.png`),
            fullPage: true,
          });
        }
      }
    }
  }
}

async function captureLocaleDesktopScreenshots(page: Page) {
  if (!SCREENSHOT_DIR) return;
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const loc of ['ja', 'vi'] as const) {
    for (const route of ['/admin/venues', '/admin/import', '/admin/recovery']) {
      await page.goto(`/${loc}${route}`);
      const safe = route.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `${loc}-1440-${safe}.png`),
        fullPage: true,
      });
    }
  }
}

test('new admin content, import, and recovery pages pass axe AAA at 320/390/1440 across 3 locales and largest text', async ({
  page,
}) => {
  const admin = randomAccount('ca11y');
  await signUpVerifyAndSignIn(page, admin);
  grantAdminCli(admin.email);

  await page.goto('/admin/venues');
  const firstVenueHref = await page.locator('main a[href*="/admin/venues/"]').first().getAttribute('href');
  const venueSlug = firstVenueHref?.includes('/new') ? 'tokyo' : (firstVenueHref?.split('/').pop() ?? 'tokyo');

  const routes = [
    '/admin/venues',
    `/admin/venues/${venueSlug}`,
    '/admin/horses',
    '/admin/jockeys',
    '/admin/import',
    '/admin/recovery',
  ];

  await runLocaleViewportA11y(page, routes);
  await captureLocaleDesktopScreenshots(page);

  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto('/admin/import');
  await page.evaluate(() => {
    document.documentElement.dataset.contrast = 'high';
    document.documentElement.dataset.size = 'largest';
  });
  await page.locator('main form button[type="submit"]').first().click();
  await expect(page.locator('main [role="alert"]')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const importErrAxe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
  expect(importErrAxe.violations, 'import error largest-text high-contrast axe AAA').toEqual([]);
});
