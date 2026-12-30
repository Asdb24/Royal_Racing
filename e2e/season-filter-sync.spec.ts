import { expect, test, type Page, type Route } from '@playwright/test';

const field = (page: Page, name: string) => page.locator(`form[role="search"] [name="${name}"]`);

async function openFiltered(page: Page, path: string): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path, { waitUntil: 'networkidle' });
}

async function applyFilters(page: Page): Promise<void> {
  await page.locator('form[role="search"] details button[type="submit"]').click();
}

for (const prefix of ['', '/ja', '/vi']) {
  test(`clearing the filters also empties the controls and keeps focus (${prefix || '/en'})`, async ({ page }) => {
    await openFiltered(page, `${prefix}/season?season=2027`);
    await field(page, 'grade').selectOption('G1');
    await field(page, 'q').fill('derby');
    await applyFilters(page);
    await expect(page).toHaveURL(/grade=G1/);
    await expect(page).toHaveURL(/q=derby/);
    await expect(field(page, 'grade')).toHaveValue('G1');
    await expect(field(page, 'q')).toHaveValue('derby');

    await page.locator('form[role="search"] a[href*="/season"]').click();
    await expect(page).not.toHaveURL(/grade=|q=/);
    await expect(field(page, 'grade')).toHaveValue('');
    await expect(field(page, 'q')).toHaveValue('');
    await expect(field(page, 'q')).toBeFocused();

    // F7a: select month=5 and wait for navigation so the negative assertion runs after commit
    await field(page, 'month').selectOption('5');
    await applyFilters(page);
    await expect(page).toHaveURL(/month=5/);
    await expect(page).not.toHaveURL(/grade=|q=/);
  });
}

test('controls follow a map region, Back and Forward (F7b)', async ({ page }) => {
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
  await expect(field(page, 'grade')).toHaveValue('G1');

  await page.goForward();
  await expect(page).toHaveURL(/region=New\+York/);
  await expect(field(page, 'country')).toHaveValue('US');
  await expect(field(page, 'region')).toHaveValue('New York');
  await expect(field(page, 'grade')).toHaveValue('G1');
});

test('a choice that was never applied does not survive a filter change', async ({ page }) => {
  await openFiltered(page, '/season?season=2027&grade=G1&surface=turf');
  await field(page, 'month').selectOption('5');
  await page.locator('form[role="search"] a[href*="/season"]').click();
  await expect(page).not.toHaveURL(/grade=|surface=/);
  await expect(field(page, 'grade')).toHaveValue('');
  await expect(field(page, 'surface')).toHaveValue('');
  await expect(field(page, 'month')).toHaveValue('');

  // Switching view=all clears an unapplied select even though filter values stay empty (F4 / F7b)
  await field(page, 'discipline').selectOption('gallop');
  await page.locator('a[href*="view=all"]').first().click();
  await expect(page).toHaveURL(/view=all/);
  await expect(field(page, 'discipline')).toHaveValue('');
});

test('the menu link for this page also drops a search that was typed but not sent', async ({ page }) => {
  await page.goto('/season?country=JP&q=Derby');
  await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
  const search = page.locator('input[name="q"]');
  await search.fill('Kyoto');
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Race days' }).click();
  // The unfiltered season is the largest page, so a busy machine needs longer than the usual limit.
  await expect(page).toHaveURL(/\/season$/, { timeout: 15_000 });
  await expect(search).toHaveValue('');
});

test('switching country drops a region from the previous country on form and server (F1)', async ({ page }) => {
  await openFiltered(page, '/season?season=2027&country=US&region=New+York');
  await field(page, 'country').selectOption('JP');
  await expect(field(page, 'region')).toHaveValue('');
  await applyFilters(page);
  await expect(page).toHaveURL(/country=JP/);
  await expect(page).not.toHaveURL(/region=/);
  await expect(page.locator('main [role="status"]')).toHaveCount(1);
  await expect(page.locator('main [role="status"]')).not.toContainText('No matching races');

  await openFiltered(page, '/season?season=2027&country=JP&region=New+York');
  await expect(page.locator('main [role="status"]')).not.toContainText('No matching races');
  await expect(page.locator('[data-filter-chip="1"]')).toHaveCount(1);
});

test('removing a chip moves focus to the next chip or search field (F5a)', async ({ page }) => {
  await openFiltered(page, '/season?season=2027&grade=G1&surface=turf');
  const firstChip = page.locator('[data-filter-chip="1"]').first();
  await firstChip.focus();
  await firstChip.press('Enter');
  await expect(page).not.toHaveURL(/grade=G1/);
  await expect(page.locator('[data-filter-chip="1"]')).toHaveCount(1);
  await expect(page.locator('[data-filter-chip="1"]').first()).toBeFocused();

  await page.locator('[data-filter-chip="1"]').first().press('Enter');
  await expect(page).not.toHaveURL(/surface=turf/);
  await expect(field(page, 'q')).toBeFocused();
});

test('searching with Enter keeps focus and normalizes whitespace (F4)', async ({ page }) => {
  await openFiltered(page, '/season?season=2027');
  await field(page, 'q').fill('  derby ');
  await field(page, 'q').press('Enter');
  await expect(page).toHaveURL(/q=derby/);
  await expect(field(page, 'q')).toHaveValue('derby');
  await expect(field(page, 'q')).toBeFocused();

  await field(page, 'q').fill('  kentucky   derby ');
  await field(page, 'q').press('Enter');
  await expect(page).toHaveURL(/q=kentucky\+derby/);
  await expect(field(page, 'q')).toHaveValue('kentucky derby');
  await expect(field(page, 'q')).toBeFocused();
});

test('catalog reset keeps focus in search and keeps single status live region (C6a)', async ({ page }) => {
  for (const path of ['/venues?q=Tokyo', '/horses?q=Deep', '/jockeys?q=Take']) {
    await openFiltered(page, path);
    await expect(page.locator('main [role="status"]')).toHaveCount(1);
    await page.locator('form[role="search"] a[href]').click();
    await expect(page).not.toHaveURL(/q=/);
    await expect(field(page, 'q')).toBeFocused();
  }
});

test('in-flight typing and IME composition survive delayed navigation commit (F3 / C1)', async ({ page }) => {
  for (const spec of [
    {
      path: '/season?season=2027&grade=G1',
      urlPattern: /region=New\+York/,
      trigger: async () => {
        await page.locator('a[href*="region=New+York"]').first().click();
      },
      targetUrlRe: /region=New\+York/,
    },
    {
      path: '/venues?country=JP',
      urlPattern: /country=US/,
      trigger: async () => {
        await field(page, 'country').selectOption('US');
        await page.locator('form[role="search"] button[type="submit"]').first().click();
      },
      targetUrlRe: /country=US/,
    },
  ]) {
    await openFiltered(page, spec.path);
    let closed = false;
    const inflight: Promise<void>[] = [];
    const handler = async (route: Route) => {
      const work = (async () => {
        await new Promise((r) => setTimeout(r, 400));
        if (!closed) {
          await route.continue().catch(() => {});
        }
      })();
      inflight.push(work);
      await work;
    };
    await page.route(spec.urlPattern, handler);
    await spec.trigger();
    const q = field(page, 'q');
    await q.focus();
    await q.evaluate((el) => {
      const input = el as HTMLInputElement;
      input.dispatchEvent(new CompositionEvent('compositionstart', { data: 'に' }));
      input.value = 'にほ';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect(page).toHaveURL(spec.targetUrlRe);
    await page.waitForTimeout(150);
    await expect(q).toHaveValue('にほ');
    await q.evaluate((el) => {
      el.dispatchEvent(new CompositionEvent('compositionend', { data: 'にほ' }));
    });
    closed = true;
    await page.unroute(spec.urlPattern, handler);
    await Promise.all(inflight);
  }
});
