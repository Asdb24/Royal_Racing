import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { grantAdminCli, randomAccount, signUpVerifyAndSignIn } from './admin-helpers';
import { expectAxeClean, expectNoSidewaysScroll, expectReadableAndTappable } from './support/admin-page-checks';

const SCREENSHOT_DIR = process.env.ADMIN_SCREENSHOT_DIR || '';
test.describe.configure({ timeout: 180_000 });

test.beforeAll(async () => {
  if (SCREENSHOT_DIR) {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  }
});

test('admin pages pass axe AAA, >=16px text, >=44px targets, and no overflow across 3 locales', async ({
  page,
}) => {
  const adminAccount = randomAccount('a11y');
  await signUpVerifyAndSignIn(page, adminAccount);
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
    for (const width of [320, 390, 1440] as const) {
      await page.setViewportSize({ width, height: 900 });
      for (const route of routes) {
        const fullPath = `${prefix}${route}`;
        await page.goto(fullPath);
        const label = `${fullPath} (${width}px)`;
        await expectAxeClean(page, label);
        await expectNoSidewaysScroll(page, label);
        await expectReadableAndTappable(page, label);

        if (SCREENSHOT_DIR && width !== 320 && (route === '/admin/race-days' || route === '/admin/settings' || route === `/admin/race-days/${detailSlug}`)) {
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
  await expectAxeClean(page, 'settings with errors');

  await page.evaluate(() => {
    document.documentElement.dataset.contrast = 'high';
    document.documentElement.dataset.size = 'largest';
  });
  await expectNoSidewaysScroll(page, 'settings, largest text');
  await expectAxeClean(page, 'settings, high contrast and largest text');
});

test('the audit log keeps its changes readable on a small desktop with the largest text', async ({ page }) => {
  const adminAccount = randomAccount('a11y-audit');
  await signUpVerifyAndSignIn(page, adminAccount);
  grantAdminCli(adminAccount.email);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/admin/audit');
  await page.evaluate(() => {
    document.documentElement.dataset.size = 'largest';
  });
  const changes = await page.locator('main li details').first().boundingBox();
  expect(changes!.width, 'audit changes, largest text').toBeGreaterThan(600);
  await expectNoSidewaysScroll(page, 'audit, largest text');
});
