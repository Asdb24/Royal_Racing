import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { extractActionUrl, waitForMail } from './account-smtp';

export const ADMIN_DB_URL =
  process.env.DATABASE_URL || 'postgres://royal:royal@127.0.0.1:5434/rr_admin';

export function randomAccount(prefix = 'adm') {
  const token = crypto.randomBytes(6).toString('hex');
  return {
    name: `Test ${prefix} ${token}`,
    email: `${prefix}-${token}@royal-test.example`,
    password: `Pw-${crypto.randomBytes(8).toString('hex')}!`,
  };
}

export async function signUpVerifyAndSignIn(
  page: Page,
  smtpApiUrl: string,
  account: { name: string; email: string; password: string },
  prefix = '',
): Promise<void> {
  await page.goto(`${prefix}/sign-up`);
  await page.locator('#signup-name').fill(account.name);
  await page.locator('#signup-email').fill(account.email);
  await page.locator('#signup-password').fill(account.password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/verify\?sent=1/);
  const mail = await waitForMail(smtpApiUrl, account.email, 'verify-email');
  const url = extractActionUrl(mail, 'verify-email');
  await page.goto(url);
  await expect(page.getByRole('banner')).toBeVisible();
}

export function grantAdminCli(email: string): string {
  return execFileSync(
    process.execPath,
    ['--import', './scripts/ts-loader.mjs', 'scripts/admin-grant.mjs', email],
    {
      env: { ...process.env, DATABASE_URL: ADMIN_DB_URL },
      encoding: 'utf8',
      timeout: 15_000,
    },
  );
}
