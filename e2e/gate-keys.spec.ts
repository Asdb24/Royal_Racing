import { expect, test } from '@playwright/test';
import { randomAccount, retireSeededDays, seedOpsFixtureForEmail, signUpVerifyAndSignIn, withOpsDb } from './ops-fixtures';

test.describe.configure({ timeout: 120_000 });
test.afterEach(retireSeededDays);

test('Escape closes a scan result pressed the moment it appears', async ({ page }) => {
  const buyer = randomAccount('keybuy');
  const gateUser = randomAccount('keygate');
  await signUpVerifyAndSignIn(page, buyer);
  const fx = await seedOpsFixtureForEmail(buyer.email, 'gkey');
  await page.context().clearCookies();
  await signUpVerifyAndSignIn(page, gateUser);
  await withOpsDb((c) => c.query(`UPDATE users SET role = 'gate' WHERE email = $1`, [gateUser.email]));
  await page.goto(`/gate?day=${fx.raceDaySlug}&gate=Gate+A`);
  await expect(page.locator('main button', { hasText: /Start camera/i })).toBeEnabled({ timeout: 15_000 });

  // The observer runs right after the result enters the page, before the browser paints it.
  await page.evaluate(() => {
    new MutationObserver((changes) => {
      const added = changes.flatMap((change) => [...change.addedNodes]);
      if (!added.some((node) => node instanceof HTMLDialogElement)) return;
      document.body.dataset.results = String(Number(document.body.dataset.results ?? 0) + 1);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    }).observe(document.body, { childList: true, subtree: true });
  });

  const code = page.locator('#gate-ticket-code');
  for (const [count, ticket] of [['1', fx.staleQr], ['2', fx.cancelledTicketCode]] as const) {
    await code.fill(ticket, { timeout: 5_000 });
    await page.keyboard.press('Enter');
    await expect(page.locator('body')).toHaveAttribute('data-results', count);
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);
  }
});
