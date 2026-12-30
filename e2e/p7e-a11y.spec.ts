import { expect, test, type Page } from '@playwright/test';
import { createVerifiedUserViaAuth, openPayDb } from './checkout-support';
import { holdFirstBundleSeat, payOpenCheckout, seedBundle } from './support/bundle-fixture';
import { expectAxeClean, expectNoSidewaysScroll, expectReadableAndTappable } from './support/admin-page-checks';

const WIDTHS = [390, 1440] as const;

async function checkRoute(page: Page, route: string, within = 'main'): Promise<void> {
  for (const width of WIDTHS) {
    const label = `${route} @${width}`;
    await page.setViewportSize({ width, height: 900 });
    await page.goto(route);
    await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
    // Pieces that fade in while scrolling would otherwise be measured halfway.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expectAxeClean(page, label);
    await expectNoSidewaysScroll(page, label);
    await expectReadableAndTappable(page, label, within);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  }
}

for (const locale of ['en', 'ja', 'vi'] as const) {
  const days = {
    en: ['hanshin-2027-09-04', 'hanshin-2027-09-05'],
    ja: ['hanshin-2027-09-11', 'hanshin-2027-09-12'],
    vi: ['hanshin-2027-09-25', 'hanshin-2027-09-26'],
  } as const;

  test(`bundle and reminder pages are accessible in ${locale}`, async ({ page }) => {
    test.setTimeout(240_000);
    const payDb = await openPayDb();
    try {
      const bundle = await seedBundle(payDb, days[locale], `Access Double ${locale}`);
      await createVerifiedUserViaAuth(page, payDb.pool, { prefix: `p7e-${locale}` });
      await page.goto(`/packages/${bundle.slug}`);
      await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
      await holdFirstBundleSeat(page);
      const orderCode = await payOpenCheckout(page);

      const prefix = locale === 'en' ? '' : `/${locale}`;
      for (const route of [
        '/packages',
        `/packages/${bundle.slug}`,
        `/tickets/bundle/${orderCode}/cancel`,
        '/tickets',
        '/account',
        '/alerts/unsubscribe?token=broken',
      ]) {
        await checkRoute(page, `${prefix}${route}`);
      }
      const raceDay = `${prefix}/race-days/${days[locale][0]}`;
      await checkRoute(page, raceDay, 'section[aria-labelledby="race-day-alerts-heading"]');
      await checkRoute(page, raceDay, 'section[aria-labelledby="race-day-bundles-heading"]');
    } finally {
      await payDb.pool.end();
    }
  });
}

test('staff bundle and schedule pages are accessible', async ({ page }) => {
  test.setTimeout(180_000);
  const payDb = await openPayDb();
  try {
    const bundle = await seedBundle(payDb, ['hanshin-2027-12-11', 'hanshin-2027-12-12'], 'Staff Access Double');
    const user = await createVerifiedUserViaAuth(page, payDb.pool, { prefix: 'p7e-adm' });
    await payDb.pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [user.id]);
    for (const route of [
      '/admin/packages',
      '/admin/packages/new',
      `/admin/packages/${bundle.slug}`,
      '/admin/race-days/hanshin-2027-12-11',
    ]) {
      await checkRoute(page, route);
    }
  } finally {
    await payDb.pool.end();
  }
});

test('the seat list still fits on a narrow screen with the largest text', async ({ page }) => {
  test.setTimeout(60_000);
  const payDb = await openPayDb();
  try {
    const bundle = await seedBundle(payDb, ['hanshin-2027-12-19', 'hanshin-2027-12-25'], 'Narrow Double');
    await page.setViewportSize({ width: 320, height: 800 });
    for (const route of [`/packages/${bundle.slug}`, '/alerts/unsubscribe?token=broken']) {
      await page.goto(route);
      await page.evaluate(() => {
        document.documentElement.dataset.size = 'largest';
      });
      await expectNoSidewaysScroll(page, `${route} @320 largest`);
    }
  } finally {
    await payDb.pool.end();
  }
});
