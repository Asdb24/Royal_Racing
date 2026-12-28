import crypto from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import {
  extractActionUrl,
  startSmtpCatcher,
  waitForMail,
  type SmtpCatcher,
} from './account-smtp';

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

test.beforeAll(async () => {
  smtp = await startSmtpCatcher(10259, 10260);
});

test.afterAll(async () => {
  await smtp?.close();
});

for (const prefix of ['', '/ja', '/vi'] as const) {
  const label = prefix === '' ? '[en]' : prefix;
  for (const width of [390, 1440] as const) {
    test(`axe AAA clean on account pages (${label}, ${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const paths = [
        `${prefix}/sign-in`,
        `${prefix}/sign-up`,
        `${prefix}/verify`,
        `${prefix}/forgot`,
        `${prefix}/reset?token=sample-invalid-check`,
        `${prefix}/reset?error=INVALID_TOKEN`,
      ];
      for (const path of paths) {
        await page.goto(path);
        const result = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
        expect(result.violations, `${path} at ${width}px`).toEqual([]);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          `no overflow on ${path} at ${width}px`,
        ).toBe(true);
      }

      await page.goto(`${prefix}/sign-up`);
      await page.locator('form button[type="submit"]').click();
      await expect(page.locator('main [role="alert"]')).toBeVisible();
      const errAxe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
      expect(errAxe.violations, `sign-up error state ${label} ${width}px`).toEqual([]);
    });
  }
}

async function signUpAndOpenAccount(page: import('@playwright/test').Page): Promise<void> {
  const email = `a11y-${crypto.randomBytes(5).toString('hex')}@royal-test.example`;
  const password = `Pw-${crypto.randomBytes(8).toString('hex')}!`;
  await page.goto('/vi/sign-up');
  await page.locator('#signup-name').fill('Accessibility Runner');
  await page.locator('#signup-email').fill(email);
  await page.locator('#signup-password').fill(password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/vi\/verify\?sent=1/);
  await page.goto(extractActionUrl(await waitForMail(smtp.apiUrl, email, 'verify-email'), 'verify-email'));
  await page.goto('/vi/account');
}

test('account page passes axe AAA at 390px and 1440px and keeps >=44px targets', async ({ page }) => {
  await signUpAndOpenAccount(page);
  for (const width of [390, 1440] as const) {
    await page.setViewportSize({ width, height: 900 });
    const res = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
    expect(res.violations, `/vi/account at ${width}px`).toEqual([]);
  }

  const smallTargets = await page.evaluate(() => {
    const els = [...document.querySelectorAll('main a, main button, main input:not([type="hidden"]):not([type="checkbox"]), main select')];
    return els
      .map((el) => ({ text: (el.textContent || el.getAttribute('name') || '').trim(), rect: el.getBoundingClientRect() }))
      .filter((item) => item.rect.width > 0 && item.rect.height > 0 && item.rect.height < 44);
  });
  expect(smallTargets).toEqual([]);
});

test('account page passes axe AAA in high-contrast, 320px zoom, and largest text', async ({ page }) => {
  await signUpAndOpenAccount(page);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.evaluate(() => {
    document.documentElement.dataset.contrast = 'high';
    document.documentElement.dataset.size = 'largest';
  });
  await page.addStyleTag({
    content: '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }',
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const hcAxe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
  expect(hcAxe.violations, '/vi/account high contrast largest').toEqual([]);
});

test('keyboard-only flow from sign-up through delete account completes without mouse', async ({ page }) => {
  const email = `kb-${crypto.randomBytes(5).toString('hex')}@royal-test.example`;
  const password = `Pw-${crypto.randomBytes(8).toString('hex')}!`;

  await page.goto('/vi/sign-up');
  await page.locator('#signup-name').focus();
  await page.keyboard.type('Keyboard User');
  await page.keyboard.press('Tab');
  await expect(page.locator('#signup-email')).toBeFocused();
  await page.keyboard.type(email);
  await page.keyboard.press('Tab');
  await expect(page.locator('#signup-password')).toBeFocused();
  await page.keyboard.type(password);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Hiện Mật khẩu' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('form button[type="submit"]')).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/\/vi\/verify\?sent=1/);
  await page.goto(extractActionUrl(await waitForMail(smtp.apiUrl, email, 'verify-email'), 'verify-email'));
  await page.goto('/vi/account');

  await page.locator('#delete-password').focus();
  await page.keyboard.type(password);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Hiện Mật khẩu hiện tại để xoá tài khoản' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#delete-confirm')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.locator('#delete-confirm')).toBeChecked();
  await page.keyboard.press('Tab');
  await expect(page.locator('#delete-account button[type="submit"]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/vi\/sign-in\?deleted=1/);
});
