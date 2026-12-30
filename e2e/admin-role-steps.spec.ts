import { expect, test, type Page } from '@playwright/test';
import { grantAdminCli, randomAccount, retireSeededDays, seedOpsFixtureForEmail, signUpVerifyAndSignIn, withOpsDb } from './ops-fixtures';

test.describe.configure({ timeout: 120_000 });
test.afterEach(retireSeededDays);

const roleOf = (email: string) => withOpsDb(async (c) =>
  (await c.query<{ role: string }>('SELECT role FROM users WHERE email = $1', [email])).rows[0]!.role);

async function signUpInOwnContext(page: Page, prefix: string) {
  const account = randomAccount(prefix);
  const ctx = await page.context().browser()!.newContext();
  await signUpVerifyAndSignIn(await ctx.newPage(), account);
  await ctx.close();
  return account;
}

test('admin rights change only through the confirm button, with and without JavaScript', async ({ page, browser }) => {
  const admin = randomAccount('rsadm');
  await signUpVerifyAndSignIn(page, admin);
  grantAdminCli(admin.email);
  const target = await signUpInOwnContext(page, 'rstgt');
  const list = `/admin/users?q=${encodeURIComponent(target.email)}`;
  const row = (p: Page) => p.locator('main li', { hasText: target.email });

  await page.goto(list);
  await row(page).locator('select').selectOption('admin');
  for (let press = 0; press < 2; press += 1) {
    await row(page).getByRole('button', { name: 'Update role' }).click();
    await expect(row(page).locator('[data-rr-form-warning]')).toBeFocused();
  }
  expect(await roleOf(target.email)).toBe('customer');

  // Someone else changes the role first: this admin sees the new role and nothing is overwritten.
  await withOpsDb((c) => c.query(`UPDATE users SET role = 'gate' WHERE email = $1`, [target.email]));
  await row(page).getByRole('button', { name: 'Confirm admin access' }).click();
  await expect(row(page).getByRole('region')).toContainText('Gate');
  expect(await roleOf(target.email)).toBe('gate');

  const plain = await browser.newContext({ javaScriptEnabled: false });
  try {
    await plain.addCookies(await page.context().cookies());
    const noJs = await plain.newPage();
    await noJs.goto(list);
    await row(noJs).locator('select').selectOption('customer');
    await row(noJs).getByRole('button', { name: 'Update role' }).click();
    await expect(noJs.locator('main [data-rr-form-status]').first()).toContainText(/role/i);
    expect(await roleOf(target.email)).toBe('customer');

    await noJs.goto('/admin/horses/new');
    await noJs.locator('main form button[type="submit"]').click();
    const summaryLinks = noJs.locator('[data-rr-form-error-summary] a');
    await expect(summaryLinks.nth(2)).toBeVisible();
    const links = await summaryLinks.allTextContents();
    expect(new Set(links).size).toBe(links.length);
  } finally {
    await plain.close();
  }
});

test('a scan lost on a weak network frees the scanner, and a late answer never covers the next guest', async ({ page }) => {
  const staff = randomAccount('weak');
  await signUpVerifyAndSignIn(page, staff);
  await withOpsDb((c) => c.query(`UPDATE users SET role = 'gate' WHERE email = $1`, [staff.email]));
  const fx = await seedOpsFixtureForEmail(staff.email, 'weak');
  await page.goto(`/gate?day=${fx.raceDaySlug}&gate=Gate+A`);
  await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');

  let asked = 0;
  await page.route('**/api/gate/check-in', () => { asked += 1; });
  const dialog = page.locator('[role="dialog"]');
  await page.locator('#gate-ticket-code').fill(fx.validQr);
  await page.locator('#gate-ticket-code').press('Enter');
  await page.locator('#gate-ticket-code').press('Enter');
  await expect(dialog).toContainText('Not recorded', { timeout: 20_000 });
  expect(asked).toBe(1);

  await dialog.getByRole('button', { name: /Retry same scan/i }).click();
  await expect.poll(() => asked).toBe(2);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.unroute('**/api/gate/check-in');

  await page.locator('#gate-ticket-code').fill(fx.validQr);
  await page.locator('#gate-ticket-code').press('Enter');
  await expect(dialog).toContainText('Admit guest', { timeout: 5_000 });
});
