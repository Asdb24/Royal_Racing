import crypto from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { extractActionUrl, waitForMail } from './support/mailbox';

function randomEmail(prefix = 'acct'): string {
  return `${prefix}-${crypto.randomBytes(6).toString('hex')}@royal-test.example`;
}

function randomPassword(): string {
  return `Pw-${crypto.randomBytes(8).toString('hex')}!`;
}

async function signUpAndVerify(
  page: Page,
  opts: { name: string; email: string; password: string; signUpPath?: string },
): Promise<string> {
  await page.goto(opts.signUpPath ?? '/vi/sign-up');
  await page.locator('#signup-name').fill(opts.name);
  await page.locator('#signup-email').fill(opts.email);
  await page.locator('#signup-password').fill(opts.password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/verify\?sent=1/);
  const mail = await waitForMail(opts.email, 'verify-email');
  const url = extractActionUrl(mail, 'verify-email');
  await page.goto(url);
  return url;
}

test('[en] account pages send noindex and non-shared Cache-Control headers', async ({ request }) => {
  for (const path of ['/sign-in', '/sign-up', '/verify', '/forgot', '/reset', '/account'] as const) {
    const res = await request.get(path, { maxRedirects: 0 });
    const cache = res.headers()['cache-control'] ?? '';
    expect(cache, `cache-control on ${path}`).toMatch(/no-store|private/i);
    expect(res.headers()['x-robots-tag'] ?? '', `x-robots-tag on ${path}`).toMatch(/noindex/i);
    if (path === '/account') {
      expect([200, 307], `status on ${path}`).toContain(res.status());
      continue;
    }
    expect(res.status(), `status on ${path}`).toBe(200);
    const html = await res.text();
    expect(html, `noindex meta on ${path}`).toMatch(/<meta[^>]*name="robots"[^>]*noindex/i);
  }
});

test('localized ja/vi account pages send noindex and non-shared Cache-Control headers', async ({ request }) => {
  for (const prefix of ['/ja', '/vi'] as const) {
    for (const seg of ['/sign-in', '/sign-up', '/verify', '/forgot', '/reset', '/account'] as const) {
      const path = `${prefix}${seg}`;
      const res = await request.get(path, { maxRedirects: 0 });
      const cache = res.headers()['cache-control'] ?? '';
      expect(cache, `cache-control on ${path}`).toMatch(/no-store|private/i);
      expect(res.headers()['x-robots-tag'] ?? '', `x-robots-tag on ${path}`).toMatch(/noindex/i);
      if (seg === '/account') {
        expect([200, 307], `status on ${path}`).toContain(res.status());
        continue;
      }
      expect(res.status(), `status on ${path}`).toBe(200);
      const html = await res.text();
      expect(html, `noindex meta on ${path}`).toMatch(/<meta[^>]*name="robots"[^>]*noindex/i);
    }
  }
});

test('full Japanese sign-up from anchor page preserves locale and hash, verifies via real SMTP', async ({ page }) => {
  const email = randomEmail('ja');
  const password = randomPassword();

  await page.goto('/ja/help#help-keyboard');
  const signInLink = page.getByRole('banner').getByRole('link', { name: 'ログイン' });
  await expect(signInLink).toBeVisible();
  await expect(signInLink).toHaveAttribute('href', /next=%2Fja%2Fhelp%23help-keyboard/);
  await signInLink.click();
  await expect(page).toHaveURL(/\/ja\/sign-in\?next=/);

  await page.getByRole('link', { name: 'アカウント作成' }).click();
  await expect(page).toHaveURL(/\/ja\/sign-up\?next=/);
  await expect(page.getByRole('heading', { level: 1, name: 'アカウント作成' })).toBeVisible();
  // The notice in the form belongs to demo mode; the footer says it on every page.
  await expect(page.locator('main').getByText('ポートフォリオ用のデモサイト')).toHaveCount(0);
  await expect(page.getByRole('contentinfo').getByText('ポートフォリオ用のデモサイト')).toBeVisible();

  await page.locator('#signup-name').fill('テスト利用者');
  await page.locator('#signup-email').fill(email);
  await page.locator('#signup-password').fill(password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/ja\/verify\?sent=1/);

  const mail = await waitForMail(email, 'verify-email');
  expect(mail.subject).toContain('メールアドレス');
  await page.goto(extractActionUrl(mail, 'verify-email'));

  await expect(page).toHaveURL(/\/ja\/help#help-keyboard$/);
  await expect(page.getByRole('banner').getByRole('link', { name: 'アカウント' })).toBeVisible();
});

test('short password reports inline error, focuses field, preserves values, supports paste and show/hide', async ({ page }) => {
  const email = randomEmail('short');
  await page.goto('/vi/sign-up');
  await page.locator('#signup-name').fill('Short Password Test');
  await page.locator('#signup-email').fill(email);

  const pwInput = page.locator('#signup-password');
  await pwInput.focus();
  await page.keyboard.insertText('123456789');
  await expect(pwInput).toHaveValue('123456789');

  await page.getByRole('button', { name: 'Hiện Mật khẩu' }).click();
  await expect(pwInput).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Ẩn Mật khẩu' }).click();
  await expect(pwInput).toHaveAttribute('type', 'password');

  await page.locator('form button[type="submit"]').click();
  await expect(page.locator('#signup-password-error')).toContainText('10 ký tự');
  await expect(pwInput).toBeFocused();
  await expect(page.locator('#signup-name')).toHaveValue('Short Password Test');
  await expect(page.locator('#signup-email')).toHaveValue(email);
  await expect(page.locator('main [role="alert"]')).toBeVisible();
});

test('forgot and reset password invalidates old session', async ({ browser }) => {
  const email = randomEmail('reset');
  const oldPw = randomPassword();
  const newPw = randomPassword();

  const ctx1 = await browser.newContext();
  const page1 = await ctx1.newPage();
  await signUpAndVerify(page1, { name: 'Reset User', email, password: oldPw, signUpPath: '/vi/sign-up' });
  await expect(page1.getByRole('banner').getByRole('link', { name: 'Tài khoản' })).toBeVisible();

  await page1.goto('/vi/forgot');
  await page1.locator('#forgot-email').fill(email);
  await page1.locator('form button[type="submit"]').click();
  await expect(page1.locator('[role="status"]').filter({ hasText: 'đặt lại mật khẩu' })).toBeVisible();

  const resetMail = await waitForMail(email, 'reset-password');
  const resetLink = extractActionUrl(resetMail, 'reset-password');

  const ctx2 = await browser.newContext();
  const page2 = await ctx2.newPage();
  await page2.goto(resetLink);
  await expect(page2).toHaveURL(/\/vi\/reset\?token=/);
  await page2.locator('#reset-password').fill(newPw);
  await page2.locator('form button[type="submit"]').click();
  await expect(page2).toHaveURL(/\/vi\/sign-in\?reset=1/);

  await page1.goto('/vi/account');
  await expect(page1).toHaveURL(/\/vi\/sign-in\?/);

  await page2.locator('#signin-email').fill(email);
  await page2.locator('#signin-password').fill(newPw);
  await page2.locator('form button[type="submit"]').click();
  await expect(page2.getByRole('banner').getByRole('link', { name: 'Tài khoản' })).toBeVisible();

  await ctx1.close();
  await ctx2.close();
});

test('profile edit, password change, multi-device session revoke, and password-confirmed deletion', async ({ browser }) => {
  const email = randomEmail('profile');
  const pw1 = randomPassword();
  const pw2 = randomPassword();

  const ctx1 = await browser.newContext();
  const page1 = await ctx1.newPage();
  await signUpAndVerify(page1, { name: 'Initial Name', email, password: pw1, signUpPath: '/vi/sign-up' });

  await page1.goto('/vi/account');
  await page1.locator('#profile-name').fill('Updated Name');
  await page1.locator('#profile-mail-locale').selectOption('ja');
  await page1.locator('#profile button[type="submit"]').click();
  await expect(page1.locator('#profile [role="status"]')).toContainText('Đã cập nhật');

  await page1.locator('#current-password').fill(pw1);
  await page1.locator('#new-password').fill(pw2);
  await page1.locator('#password button[type="submit"]').click();
  await expect(page1.locator('#password [role="status"]')).toContainText('Đã đổi mật khẩu');

  const ctx2 = await browser.newContext({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1' });
  const page2 = await ctx2.newPage();
  await page2.goto('/vi/sign-in');
  await page2.locator('#signin-email').fill(email);
  await page2.locator('#signin-password').fill(pw2);
  await page2.locator('form button[type="submit"]').click();
  await expect(page2.getByRole('banner').getByRole('link', { name: 'Tài khoản' })).toBeVisible();

  await page1.reload();
  const deviceItems = page1.locator('#devices li');
  await expect(deviceItems).toHaveCount(2);
  await page1.locator('#devices li').filter({ hasText: 'iOS' }).getByRole('button', { name: /Đăng xuất thiết bị/ }).click();
  await expect(page1.locator('#devices [role="status"]')).toContainText('Đã đăng xuất thiết bị');
  await expect(deviceItems).toHaveCount(1);

  await page2.goto('/vi/account');
  await expect(page2).toHaveURL(/\/vi\/sign-in\?/);

  await page1.locator('#delete-password').fill('wrong-password-1234');
  await page1.locator('#delete-confirm').check();
  await page1.locator('#delete-account button[type="submit"]').click();
  await expect(page1.locator('#delete-password-error')).toBeVisible();
  await expect(page1.locator('#delete-password')).toBeFocused();

  await page1.locator('#delete-password').fill(pw2);
  await page1.locator('#delete-confirm').check();
  await page1.locator('#delete-account button[type="submit"]').click();
  await expect(page1).toHaveURL(/\/vi\/sign-in\?deleted=1/);

  await page1.locator('#signin-email').fill(email);
  await page1.locator('#signin-password').fill(pw2);
  await page1.locator('form button[type="submit"]').click();
  await expect(page1.locator('main [role="alert"]')).toBeVisible();

  await ctx1.close();
  await ctx2.close();
});
