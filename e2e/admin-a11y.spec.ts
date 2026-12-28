import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { startSmtpCatcher, type SmtpCatcher } from './account-smtp';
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
let smtp: SmtpCatcher;

test.describe.configure({ timeout: 180_000 });

test.beforeAll(async () => {
  smtp = await startSmtpCatcher(10259, 10260);
  if (SCREENSHOT_DIR) {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  }
});

test.afterAll(async () => {
  await smtp?.close();
});

async function assertMinFontAndTargets(page: Page, contextLabel: string): Promise<void> {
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
      if (!el) continue;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (el.closest('.sr-only')) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const size = Number.parseFloat(style.fontSize);
      if (size < 16) out.push({ text: text.slice(0, 40), size });
    }
    return out;
  });
  expect(smallTexts, `fontSize >= 16 on ${contextLabel}`).toEqual([]);

  const smallTargets = await page.evaluate(() => {
    const els = [
      ...document.querySelectorAll(
        'main a, main button, main input:not([type="hidden"]):not([type="checkbox"]), main select',
      ),
    ];
    return els
      .map((el) => ({
        text: (el.textContent || el.getAttribute('name') || '').trim().slice(0, 30),
        height: el.getBoundingClientRect().height,
        width: el.getBoundingClientRect().width,
      }))
      .filter((item) => item.width > 0 && item.height > 0 && item.height < 44);
  });
  expect(smallTargets, `target height >= 44 on ${contextLabel}`).toEqual([]);
}

test('admin pages pass axe AAA, >=16px text, >=44px targets, and no overflow across 3 locales', async ({
  page,
}) => {
  const adminAccount = randomAccount('a11y');
  await signUpVerifyAndSignIn(page, smtp.apiUrl, adminAccount);
  grantAdminCli(adminAccount.email);

  await page.goto('/admin/race-days');
  const firstManageHref = await page
    .locator('main a[href*="/admin/race-days/"]')
    .first()
    .getAttribute('href');
  expect(firstManageHref).toBeTruthy();
  const detailSlug = firstManageHref!.split('/').pop()!;

  const routes = [
    '/admin',
    '/admin/settings',
    '/admin/users',
    '/admin/audit',
    '/admin/race-days',
    `/admin/race-days/${detailSlug}`,
  ];

  for (const prefix of ['', '/ja', '/vi'] as const) {
    const locLabel = prefix === '' ? 'en' : prefix.slice(1);
    for (const width of [390, 1440] as const) {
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
        await assertMinFontAndTargets(page, `${fullPath} (${width}px)`);

        if (SCREENSHOT_DIR && (route === '/admin/race-days' || route === '/admin/settings' || route === `/admin/race-days/${detailSlug}`)) {
          const safeRoute = route.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `${locLabel}-${width}-${safeRoute}.png`),
            fullPage: true,
          });
        }
      }
    }
  }

  // Also verify error state & high-contrast largest-text mode on settings.
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/admin/settings');
  await page.locator('#setting-hold-minutes').fill('0');
  await page.locator('main form button[type="submit"]').click();
  await expect(page.locator('main [role="alert"]')).toBeVisible();
  const errAxe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
  expect(errAxe.violations, 'settings error state axe AAA').toEqual([]);

  await page.evaluate(() => {
    document.documentElement.dataset.contrast = 'high';
    document.documentElement.dataset.size = 'largest';
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const hcAxe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
  expect(hcAxe.violations, 'settings high-contrast largest text axe AAA').toEqual([]);
});
