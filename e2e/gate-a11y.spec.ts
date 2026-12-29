import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  grantAdminCli,
  OPS_SCREENSHOT_DIR,
  randomAccount,
  retireSeededDays,
  seedOpsFixtureForEmail,
  signUpVerifyAndSignIn,
  type SeededOpsFixture,
} from './ops-fixtures';
import { expectAxeClean, expectNoSidewaysScroll, expectReadableAndTappable } from './support/admin-page-checks';

test.describe.configure({ timeout: 240_000 });

test.afterEach(retireSeededDays);

test.beforeAll(() => {
  fs.mkdirSync(OPS_SCREENSHOT_DIR, { recursive: true });
});

async function auditRouteMatrix(page: Page, routes: Array<{ path: string; shot: string }>) {
  for (const prefix of ['', '/ja', '/vi'] as const) {
    const loc = prefix === '' ? 'en' : prefix.slice(1);
    for (const width of [390, 1440] as const) {
      await page.setViewportSize({ width, height: 900 });
      for (const r of routes) {
        const fullPath = `${prefix}${r.path}`;
        await page.goto(fullPath);
        if (r.shot === 'gate-scanner') {
          await expect(page.locator('#gate-camera-heading').locator('..').locator('button')).toBeEnabled({ timeout: 15_000 });
        }
        const label = `${fullPath} (${width}px)`;
        await expectNoSidewaysScroll(page, label);
        await expectReadableAndTappable(page, label);
        await expectAxeClean(page, label);
        const saveShot =
          ((loc === 'en' || loc === 'vi') && width === 390) ||
          (loc === 'en' && width === 1440) ||
          (loc === 'ja' && width === 1440 && (r.shot === 'admin-order-detail' || r.shot === 'gate-scanner'));
        if (saveShot) {
          await page.screenshot({ path: path.join(OPS_SCREENSHOT_DIR, `${loc}-${width}-${r.shot}.png`), fullPage: true });
        }
        await page.evaluate(() => { document.documentElement.dataset.contrast = 'high'; });
        await expectAxeClean(page, `${label}, high contrast`);
        await page.evaluate(() => { delete document.documentElement.dataset.contrast; });
      }
    }
  }
}

async function scan(page: Page, code: string) {
  await page.locator('#gate-ticket-code').fill(code);
  await page.locator('main form button[type="submit"]').click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

/** Every answer a guard can get, on the smallest phone and in every language. */
async function auditScanResults(page: Page, fx: SeededOpsFixture) {
  const gate = `/gate?day=${fx.raceDaySlug}&gate=Main+Gate`;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(gate);
  await expect(page.locator('main button', { hasText: /Start camera/i })).toBeEnabled({ timeout: 15_000 });
  await scan(page, fx.validQr);
  await expect(page.getByRole('dialog')).toContainText('Admit guest');
  await expectAxeClean(page, 'gate result ADMITTED');
  await page.screenshot({ path: path.join(OPS_SCREENSHOT_DIR, 'en-390-gate-admitted.png') });

  await page.setViewportSize({ width: 320, height: 640 });
  const answers = { used: fx.validQr, 'wrong-day': fx.wrongDayQr, 'out-of-date': fx.staleQr, cancelled: fx.cancelledTicketCode, unreadable: 'not a ticket' };
  for (const locale of ['en', 'ja', 'vi']) {
    await page.goto(locale === 'en' ? gate : `/${locale}${gate}`);
    await page.waitForFunction(() => document.documentElement.dataset.motionReady === '1');
    for (const [name, code] of Object.entries(answers)) {
      const label = `gate result ${name}, ${locale}, 320px`;
      await scan(page, code);
      await expectAxeClean(page, label);
      await expectNoSidewaysScroll(page, label);
      await page.screenshot({ path: path.join(OPS_SCREENSHOT_DIR, `${locale}-320-gate-${name}.png`) });
      await page.evaluate(() => { document.documentElement.dataset.contrast = 'high'; });
      await expectAxeClean(page, `${label}, high contrast`);
      await page.evaluate(() => { delete document.documentElement.dataset.contrast; });
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
  }
}

test('admin orders, cancel, recovery, and gate pages pass axe AAA across 3 locales, 320/390/1440px, and normal/high contrast', async ({
  page,
}) => {
  const admin = randomAccount('opsa11y');
  const buyer = randomAccount('buya11y');
  const consoleErrors: string[] = [];
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => consoleErrors.push(err.message));

  await signUpVerifyAndSignIn(page, buyer);
  const fx = await seedOpsFixtureForEmail(buyer.email, 'a11y1');
  await page.context().clearCookies();
  await signUpVerifyAndSignIn(page, admin);
  grantAdminCli(admin.email);

  const routes = [
    { path: '/admin/orders', shot: 'admin-orders' },
    { path: `/admin/orders/${fx.orderCode}`, shot: 'admin-order-detail' },
    { path: `/admin/race-days/${fx.raceDaySlug}/cancel`, shot: 'admin-cancel-day' },
    { path: '/admin/recovery', shot: 'admin-recovery' },
    { path: '/gate', shot: 'gate-shift-picker' },
    { path: `/gate?day=${fx.raceDaySlug}&gate=Main+Gate`, shot: 'gate-scanner' },
  ];
  await page.setViewportSize({ width: 320, height: 800 });
  for (const r of routes) {
    await page.goto(r.path);
    await expectNoSidewaysScroll(page, `${r.path} (320px)`);
  }
  await auditRouteMatrix(page, routes);

  await auditScanResults(page, fx);
  expect(consoleErrors).toEqual([]);
});
