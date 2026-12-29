import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { grantAdminCli, randomAccount, signUpVerifyAndSignIn } from './admin-helpers';
import { expectAxeClean, expectNoSidewaysScroll, expectReadableAndTappable } from './support/admin-page-checks';

const SCREENSHOT_DIR = process.env.ADMIN_SCREENSHOT_DIR || '';
test.describe.configure({ timeout: 480_000 });

test.beforeAll(() => {
  if (SCREENSHOT_DIR) fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
});

async function runLocaleViewportA11y(page: Page, routes: string[]) {
  for (const prefix of ['', '/ja', '/vi'] as const) {
    const loc = prefix === '' ? 'en' : prefix.slice(1);
    for (const width of [320, 390, 1440] as const) {
      await page.setViewportSize({ width, height: 900 });
      for (const route of routes) {
        const fullPath = `${prefix}${route}`;
        await page.goto(fullPath);
        const label = `${fullPath} (${width}px)`;
        await expectAxeClean(page, label);
        await expectNoSidewaysScroll(page, label);
        await expectReadableAndTappable(page, label);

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

  const firstSlug = async (list: string) => {
    await page.goto(list);
    const hrefs = await page.locator(`main a[href*="${list}/"]`).evaluateAll((links) => links.map((link) => link.getAttribute('href')!));
    return hrefs.find((href) => !href.endsWith('/new'))!;
  };
  const routes = [
    '/admin/venues',
    '/admin/venues/new',
    `/admin/venues/${venueSlug}`,
    `/admin/venues/${venueSlug}/events/new`,
    '/admin/horses',
    '/admin/horses/new',
    await firstSlug('/admin/horses'),
    '/admin/jockeys',
    '/admin/jockeys/new',
    await firstSlug('/admin/jockeys'),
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
  await expect(page.locator('#import-action-alert')).toHaveText(/\S/);
  await expectNoSidewaysScroll(page, 'import error, largest text');
  await expectAxeClean(page, 'import error, high contrast and largest text');
});
