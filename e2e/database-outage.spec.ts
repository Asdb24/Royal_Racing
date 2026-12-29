import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { startSiteWithSwitch, type SiteWithSwitch } from './support/broken-database';

// A search is never cached. Other specs fill the cache on disk, which this copy of the site also reads,
// and a cached page rightly keeps working without the database.
const PAGES = [
  { path: '/season?q=derby', heading: 'Could not load data', retry: 'Try again' },
  { path: '/ja/horses?q=a', heading: 'データを読み込めませんでした', retry: 'もう一度試す' },
  { path: '/vi/race-days/tokyo-2027-05-30', heading: 'Không tải được dữ liệu', retry: 'Thử lại' },
];

let site: SiteWithSwitch;

test.beforeAll(async () => {
  test.setTimeout(60_000);
  site = await startSiteWithSwitch();
});

test.afterAll(async () => {
  await site?.stop();
});

test.afterEach(() => site.restoreDatabase());

for (const { path, heading, retry } of PAGES) {
  test(`${path} explains an outage in its own language and recovers on retry`, async ({ page }) => {
    site.cutDatabase();
    await page.goto(site.url + path);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading, { timeout: 15_000 });
    await expect(page).toHaveTitle(/Royal Racing/);
    await expect(page.getByRole('banner')).toBeVisible();
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag2aaa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(violations).toEqual([]);

    site.restoreDatabase();
    await page.getByRole('button', { name: retry }).click();
    await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(heading, { timeout: 15_000 });
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page).not.toHaveTitle(new RegExp(heading));
  });
}
