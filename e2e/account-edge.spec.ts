import crypto from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  extractActionUrl,
  startSmtpCatcher,
  waitForMail,
  type SmtpCatcher,
} from './account-smtp';

let smtp: SmtpCatcher;

function randomEmail(prefix = 'edge'): string {
  return `${prefix}-${crypto.randomBytes(6).toString('hex')}@royal-test.example`;
}

function randomPassword(): string {
  return `Pw-${crypto.randomBytes(8).toString('hex')}!`;
}

test.beforeAll(async () => {
  smtp = await startSmtpCatcher(10259, 10260);
});

test.afterAll(async () => {
  await smtp?.close();
});

test('malicious next values redirect safely to localized home', async ({ page }) => {
  const email = randomEmail('next');
  const password = randomPassword();

  await page.goto('/vi/sign-up');
  await page.locator('#signup-name').fill('Safe Next Tester');
  await page.locator('#signup-email').fill(email);
  await page.locator('#signup-password').fill(password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/vi\/verify\?sent=1/);
  await page.goto(extractActionUrl(await waitForMail(smtp.apiUrl, email, 'verify-email'), 'verify-email'));
  await page.getByRole('banner').getByRole('link', { name: 'Tài khoản' }).click();
  await page.getByRole('button', { name: 'Đăng xuất' }).first().click();
  await expect(page).toHaveURL(/\/vi\/?$/);

  for (const evil of [
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    'javascript:alert(1)',
  ]) {
    await page.goto(`/vi/sign-in?next=${encodeURIComponent(evil)}`);
    await page.locator('#signin-email').fill(email);
    await page.locator('#signin-password').fill(password);
    await page.locator('form button[type="submit"]').click();
    await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:\d+\/vi\/?$/);
    await page.goto('/vi/account');
    await page.getByRole('button', { name: 'Đăng xuất' }).first().click();
    await expect(page).toHaveURL(/\/vi\/?$/);
  }
});

test('duplicate sign-up and unknown forgot password do not enumerate accounts', async ({ page }) => {
  const email = randomEmail('enum');
  const unknownEmail = randomEmail('unknown');
  const password = randomPassword();

  await page.goto('/ja/sign-up');
  await page.locator('#signup-name').fill('Enum User');
  await page.locator('#signup-email').fill(email);
  await page.locator('#signup-password').fill(password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/ja\/verify\?sent=1/);
  const firstText = await page.locator('main h1').textContent();

  await page.goto('/ja/sign-up');
  await page.locator('#signup-name').fill('Duplicate User');
  await page.locator('#signup-email').fill(email.toUpperCase());
  await page.locator('#signup-password').fill(password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/ja\/verify\?sent=1/);
  expect(await page.locator('main h1').textContent()).toBe(firstText);

  await page.goto('/ja/forgot');
  await page.locator('#forgot-email').fill(email);
  await page.locator('form button[type="submit"]').click();
  const knownMsg = await page.locator('[role="status"]').last().textContent();

  await page.goto('/ja/forgot');
  await page.locator('#forgot-email').fill(unknownEmail);
  await page.locator('form button[type="submit"]').click();
  const unknownMsg = await page.locator('[role="status"]').last().textContent();
  expect(unknownMsg).toBe(knownMsg);
});

test('handles mixed-case spaced email, 200-char name, emoji, and Arabic RTL without overflow', async ({ page }) => {
  const rawEmail = `  ${randomEmail('Case').toUpperCase()}  `;
  const normalized = rawEmail.trim().toLowerCase();
  const password = randomPassword();
  const longName = `محمد العلي 🐎 ${'A'.repeat(180)}`;
  expect([...longName].length).toBeLessThanOrEqual(200);

  await page.goto('/vi/sign-up');
  await page.locator('#signup-name').fill(longName);
  await page.locator('#signup-email').fill(rawEmail);
  await page.locator('#signup-password').fill(password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/vi\/verify\?sent=1/);

  const mail = await waitForMail(smtp.apiUrl, normalized, 'verify-email');
  await page.goto(extractActionUrl(mail, 'verify-email'));
  await page.goto('/vi/account');

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.locator('#profile-name')).toHaveValue(longName);
});

test('expired/invalid verify and reset links show clear recovery UI', async ({ page }) => {
  await page.goto('/vi/verify?done=1&error=INVALID_TOKEN');
  await expect(page.locator('main [role="alert"]')).toContainText('hết hạn');
  await expect(page.locator('#verify-email')).toBeVisible();

  await page.goto('/vi/reset?error=INVALID_TOKEN');
  await expect(page.locator('main [role="alert"]')).toContainText('hết hạn');
  await expect(page.getByRole('link', { name: 'Yêu cầu liên kết mới' })).toBeVisible();

  await page.goto('/vi/reset');
  await expect(page.locator('main [role="alert"]')).toBeVisible();
});

test('two tabs: revoking session in tab 2 redirects tab 1 back to section after expiry', async ({ browser }) => {
  const email = randomEmail('tabs');
  const password = randomPassword();
  const ctx = await browser.newContext();
  const tab1 = await ctx.newPage();
  await tab1.goto('/vi/sign-up');
  await tab1.locator('#signup-name').fill('Tab User');
  await tab1.locator('#signup-email').fill(email);
  await tab1.locator('#signup-password').fill(password);
  await tab1.locator('form button[type="submit"]').click();
  await expect(tab1).toHaveURL(/\/vi\/verify\?sent=1/);
  await tab1.goto(extractActionUrl(await waitForMail(smtp.apiUrl, email, 'verify-email'), 'verify-email'));

  await tab1.goto('/vi/account');
  const tab2 = await ctx.newPage();
  await tab2.goto('/vi/account');
  await tab2.getByRole('button', { name: 'Đăng xuất' }).first().click();
  await expect(tab2).toHaveURL(/\/vi\/?$/);

  await tab1.locator('#profile-name').fill('Typed After Sign Out');
  await tab1.locator('#profile button[type="submit"]').click();
  await expect(tab1).toHaveURL(/\/vi\/sign-in\?reason=session-expired&next=.*%23profile/);
  await ctx.close();
});

test('rate limits 6th failed sign-in attempt and states wait time', async ({ page }) => {
  const email = randomEmail('rl');
  await page.goto('/vi/sign-in');
  for (let i = 1; i <= 5; i += 1) {
    await page.locator('#signin-email').fill(email);
    await page.locator('#signin-password').fill('wrong-password-123');
    await page.locator('form button[type="submit"]').click();
    await expect(page.locator('main [role="alert"]')).toContainText('chưa đúng');
  }
  await page.locator('#signin-email').fill(email);
  await page.locator('#signin-password').fill('wrong-password-123');
  await page.locator('form button[type="submit"]').click();
  await expect(page.locator('main [role="alert"]')).toContainText('chờ');
  await expect(page.locator('main [role="alert"]')).toContainText('giây');
});

test('core account flows work with JavaScript disabled', async ({ browser }) => {
  const email = randomEmail('nojs');
  const password = randomPassword();
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();

  await page.goto('/vi/sign-up');
  await page.locator('#signup-name').fill('NoJS User');
  await page.locator('#signup-email').fill(email);
  await page.locator('#signup-password').fill('short');
  await page.locator('form button[type="submit"]').click();
  await expect(page.locator('#signup-password-error')).toContainText('10 ký tự');
  await expect(page.locator('#signup-email')).toHaveValue(email);

  await page.locator('#signup-password').fill(password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/vi\/verify\?sent=1/);

  await page.goto(extractActionUrl(await waitForMail(smtp.apiUrl, email, 'verify-email'), 'verify-email'));
  await page.goto('/vi/account');
  await page.locator('#profile-name').fill('NoJS Updated');
  await page.locator('#profile button[type="submit"]').click();
  await expect(page.locator('#profile [role="status"]')).toContainText('Đã cập nhật');

  await page.locator('#delete-password').fill(password);
  await page.locator('#delete-confirm').check();
  await page.locator('#delete-account button[type="submit"]').click();
  await expect(page).toHaveURL(/\/vi\/sign-in\?deleted=1/);
  await ctx.close();
});
