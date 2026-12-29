import { expect, test } from '@playwright/test';

test('clearing filters from an empty result moves focus to a visible search box', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 640 });
  for (const path of ['/season', '/venues', '/horses', '/jockeys']) {
    await page.goto(`${path}?q=zzzz-nothing`, { waitUntil: 'networkidle' });
    const reset = page
      .locator('main')
      .getByRole('link', { name: /^(Clear filters|All racecourses|All horses|All jockeys)$/ })
      .last();
    await reset.focus();
    await page.keyboard.press('Enter');
    await expect(page, path).not.toHaveURL(/zzzz/);

    const search = page.locator('form[role="search"] input[name="q"]');
    await expect(search, path).toBeFocused();
    await expect(search, path).toBeInViewport({ ratio: 1 });
    const covered = await search.evaluate((input) => {
      const box = input.getBoundingClientRect();
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + 4);
      return top !== input;
    });
    expect(covered, `${path}: search box under the header`).toBe(false);
  }
});

test('unknown API addresses answer in JSON and the site icon exists', async ({ request }) => {
  for (const path of ['/api', '/api/nonexistent', '/api/health/nope']) {
    const response = await request.get(path, { headers: { 'x-rr-locale': 'ja' } });
    expect(response.status(), path).toBe(404);
    expect(await response.json(), path).toEqual({ error: 'not_found' });
  }
  expect((await request.post('/api/nonexistent', { data: {} })).status()).toBe(404);
  expect((await request.get('/api/health')).status()).toBe(200);

  const icon = await request.get('/favicon.ico');
  expect(icon.status()).toBe(200);
  expect(icon.headers()['content-type']).toContain('image/');
});

test('a wrongly cased language address keeps working language links on a missing page', async ({ page, request }) => {
  const redirect = await request.get('/JA/venues/nonexistent', { maxRedirects: 0 });
  expect(redirect.status()).toBe(308);
  const response = await page.goto('/JA/venues/nonexistent', { waitUntil: 'networkidle' });
  expect(response?.status()).toBe(404);
  await expect(page).toHaveURL(/\/ja\/venues\/nonexistent$/);
  await expect(page.locator('.rr-lang-popover a[hreflang="vi"]')).toHaveAttribute('href', '/vi/venues/nonexistent');
  await expect(page.locator('.rr-lang-popover a[hreflang="en"]')).toHaveAttribute('href', /^(\/en)?\/venues\/nonexistent$/);
});

test('an unknown region is ignored and an upper-case address names the real page', async ({ page }) => {
  await page.goto('/season?region=Atlantis');
  await expect(page.locator('.rr-season-row').first()).toBeAttached();
  await page.goto('/venues/TOKYO');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/venues\/tokyo$/);
});
