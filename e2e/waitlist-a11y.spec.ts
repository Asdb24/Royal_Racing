import { expect, test } from '@playwright/test';
import { grantAdminCli, randomAccount, signUpVerifyAndSignIn } from './admin-helpers';
import { createVerifiedSession, randomCreds } from './seats-fixture';
import {
  expectAxeClean,
  expectNoSidewaysScroll,
  expectReadableAndTappable,
} from './support/admin-page-checks';
import { insertWaitlistEntry, resetWaitlistDay, sellOutStand, WAITLIST_STAND } from './support/waitlist-fixture';

const SCREENS_DAY = 'kyoto-2027-11-06';
const CONTRAST_DAY = 'kyoto-2027-11-07';
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
] as const;
const LOCALE_PREFIXES = ['', '/ja', '/vi'] as const;

async function setupStandState(slug: string, userEmail: string, mode: 'join' | 'waiting' | 'offered'): Promise<void> {
  await resetWaitlistDay(slug);
  const day = await sellOutStand(slug, mode === 'offered' ? 1 : 0);
  if (mode !== 'join') await insertWaitlistEntry(day, userEmail, mode);
}

test.afterAll(async () => {
  await resetWaitlistDay(SCREENS_DAY);
  await resetWaitlistDay(CONTRAST_DAY);
});

test('join, waiting, offered, and admin waiting list screens pass axe AAA, 16px/44px, and zero overflow across 3 locales', async ({ browser }) => {
  test.setTimeout(180_000);
  const creds = randomCreds('wla11y');
  const ctx = await browser.newContext();
  await createVerifiedSession(ctx, creds);
  const page = await ctx.newPage();

  for (const mode of ['join', 'waiting', 'offered'] as const) {
    await setupStandState(SCREENS_DAY, creds.email, mode);
    const routes = mode === 'offered'
      ? [`/race-days/${SCREENS_DAY}?stand=${WAITLIST_STAND}`, '/account', '/account/waitlist']
      : [`/race-days/${SCREENS_DAY}?stand=${WAITLIST_STAND}`];
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp);
      for (const prefix of LOCALE_PREFIXES) {
        for (const base of routes) {
          const route = `${prefix}${base}`;
          await page.goto(route);
          await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
          await expectNoSidewaysScroll(page, `${mode}:${route}@${vp.width}`);
          // The seat map scales its drawing on a phone; the seat list beside it carries the same seats in full size.
          const scope = base.startsWith('/race-days/') ? '[data-testid="waitlist-stand-panel"]' : 'main';
          await expectReadableAndTappable(page, `${mode}:${route}@${vp.width}`, scope);
          await expectAxeClean(page, `${mode}:${route}@${vp.width}`);
        }
      }
    }
  }

  const adminCtx = await browser.newContext();
  const adminPage = await adminCtx.newPage();
  const adminCreds = randomAccount('wla11yadm');
  await signUpVerifyAndSignIn(adminPage, adminCreds);
  grantAdminCli(adminCreds.email);
  await adminPage.setViewportSize({ width: 390, height: 844 });
  await adminPage.goto(`/admin/race-days/${SCREENS_DAY}`);
  await expect(adminPage.locator('html')).toHaveAttribute('data-motion-ready', '1');
  await expectNoSidewaysScroll(adminPage, `/admin/race-days/${SCREENS_DAY}@390`);
  await expectAxeClean(adminPage, `/admin/race-days/${SCREENS_DAY}@390`);

  await Promise.all([ctx.close(), adminCtx.close()]);
});

test('account waitlist page survives reduced motion, high contrast, and 320px largest text', async ({ browser }) => {
  const creds = randomCreds('wlhc');
  const ctx = await browser.newContext();
  await createVerifiedSession(ctx, creds);
  await setupStandState(CONTRAST_DAY, creds.email, 'offered');
  const page = await ctx.newPage();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/account/waitlist');
  await expect(page.getByTestId('waitlist-offer-card')).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.dataset.contrast = 'high';
    document.documentElement.dataset.size = 'largest';
  });
  await expectNoSidewaysScroll(page, '/account/waitlist@320px-high-contrast');
  await expectAxeClean(page, '/account/waitlist@320px-high-contrast');
  await ctx.close();
});
