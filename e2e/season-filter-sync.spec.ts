import { expect, test, type Page } from '@playwright/test';

const field = (page: Page, name: string) => page.locator(`form[role="search"] [name="${name}"]`);

async function openFiltered(page: Page, path: string): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path, { waitUntil: 'networkidle' });
}

async function applyFilters(page: Page): Promise<void> {
  await page.locator('form[role="search"] details button[type="submit"]').click();
}

for (const prefix of ['', '/ja', '/vi']) {
  test(`clearing the filters also empties the controls (${prefix || '/en'})`, async ({ page }) => {
    await openFiltered(page, `${prefix}/season?season=2027`);
    await field(page, 'grade').selectOption('G1');
    await field(page, 'q').fill('derby');
    await applyFilters(page);
    await expect(page).toHaveURL(/grade=G1/);
    await expect(field(page, 'grade')).toHaveValue('G1');

    await page.locator('form[role="search"] a[href*="/season"]').click();
    await expect(page).not.toHaveURL(/grade=/);
    await expect(field(page, 'grade')).toHaveValue('');
    await expect(field(page, 'q')).toHaveValue('');

    await applyFilters(page);
    await expect(page).not.toHaveURL(/grade=|q=/);
  });
}

test('controls follow a map region, Back and Forward', async ({ page }) => {
  await openFiltered(page, '/season?season=2027&grade=G1');
  await page.locator('a[href*="region=New+York"]').first().click();
  await expect(page).toHaveURL(/region=New\+York/);
  await expect(field(page, 'country')).toHaveValue('US');
  await expect(field(page, 'region')).toHaveValue('New York');
  await expect(field(page, 'grade')).toHaveValue('G1');

  await page.goBack();
  await expect(page).not.toHaveURL(/region=/);
  await expect(field(page, 'country')).toHaveValue('');
  await expect(field(page, 'region')).toHaveValue('');

  await page.goForward();
  await expect(page).toHaveURL(/region=New\+York/);
  await expect(field(page, 'region')).toHaveValue('New York');
});

test('a choice that was never applied does not survive a filter change', async ({ page }) => {
  await openFiltered(page, '/season?season=2027&grade=G1&surface=turf');
  await field(page, 'month').selectOption('5');
  await page.locator('form[role="search"] a[href*="/season"]').click();
  await expect(page).not.toHaveURL(/grade=/);
  await expect(field(page, 'surface')).toHaveValue('');
  await expect(field(page, 'month')).toHaveValue('');
});

test('searching with Enter keeps the keyboard focus in the search field', async ({ page }) => {
  await openFiltered(page, '/season?season=2027');
  await field(page, 'q').fill('  derby ');
  await field(page, 'q').press('Enter');
  await expect(page).toHaveURL(/q=derby/);
  await expect(field(page, 'q')).toHaveValue('derby');
  await expect(field(page, 'q')).toBeFocused();
});
