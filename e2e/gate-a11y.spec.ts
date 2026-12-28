import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { startSmtpCatcher, type SmtpCatcher } from './account-smtp';
import {
  grantAdminCli,
  OPS_SCREENSHOT_DIR,
  randomAccount,
  seedOpsFixtureForEmail,
  signUpVerifyAndSignIn,
} from './ops-fixtures';

const AXE_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag2aaa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
  'best-practice',
] as const;

let smtp: SmtpCatcher;

test.describe.configure({ timeout: 240_000 });

test.beforeAll(async () => {
  smtp = await startSmtpCatcher(10259, 10260);
  fs.mkdirSync(OPS_SCREENSHOT_DIR, { recursive: true });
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
          await page.waitForTimeout(250);
        }
        const fits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
        expect(fits, `no overflow at ${width}px on ${fullPath}`).toBe(true);
        await assertMinFontAndTargets(page, `${fullPath} (${width}px)`);
        const axe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
        expect(axe.violations, `axe AAA normal on ${fullPath} (${width}px)`).toEqual([]);
        const saveShot =
          ((loc === 'en' || loc === 'vi') && width === 390) ||
          (loc === 'en' && width === 1440) ||
          (loc === 'ja' && width === 1440 && (r.shot === 'admin-order-detail' || r.shot === 'gate-scanner'));
        if (saveShot) {
          await page.screenshot({ path: path.join(OPS_SCREENSHOT_DIR, `${loc}-${width}-${r.shot}.png`), fullPage: true });
        }
        await page.evaluate(() => { document.documentElement.dataset.contrast = 'high'; });
        const hcAxe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
        expect(hcAxe.violations, `axe AAA high-contrast on ${fullPath} (${width}px)`).toEqual([]);
        await page.evaluate(() => { delete document.documentElement.dataset.contrast; });
      }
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

  await signUpVerifyAndSignIn(page, smtp.apiUrl, buyer);
  const fx = await seedOpsFixtureForEmail(buyer.email, 'a11y1');
  await page.context().clearCookies();
  await signUpVerifyAndSignIn(page, smtp.apiUrl, admin);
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
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `320px ${r.path}`).toBe(true);
  }
  await auditRouteMatrix(page, routes);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/gate?day=${fx.raceDaySlug}&gate=Main+Gate`);
  await expect(page.locator('main button', { hasText: /Start camera/i })).toBeEnabled({ timeout: 15_000 });
  await page.locator('#gate-ticket-code').fill(fx.validQr);
  await page.locator('main form button[type="submit"]').click();
  await expect(page.locator('[role="dialog"]')).toContainText('Admit guest');
  expect((await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze()).violations, 'ADMITTED axe').toEqual([]);
  await page.screenshot({ path: path.join(OPS_SCREENSHOT_DIR, 'en-390-gate-admitted.png') });
  await page.keyboard.press('Escape');

  await page.locator('#gate-ticket-code').fill(fx.validQr);
  await page.locator('main form button[type="submit"]').click();
  await expect(page.locator('[role="dialog"]')).toContainText('Already used');
  expect((await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze()).violations, 'ALREADY_USED axe').toEqual([]);
  await page.screenshot({ path: path.join(OPS_SCREENSHOT_DIR, 'en-390-gate-already-used.png') });

  expect(consoleErrors).toEqual([]);
});
