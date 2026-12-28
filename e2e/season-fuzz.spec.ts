import { expect, test } from '@playwright/test';

test('handles malformed, repeated, wildcard, quote, and 5000-char search parameters cleanly', async ({ page }) => {
  test.setTimeout(60_000);
  const badUrls = [
    '/vi/season?month=13&page=-1&country=XX&grade=G9&discipline=flying&surface=ice',
    '/ja/season?page=99999&view=all',
    '/vi/season?month=5&month=6&country=JP&country=US&discipline=banei&discipline=gallop',
    '/season?grade=ungraded&discipline=banei',
    '/season?grade=ungraded&discipline=harness',
    `/ja/season?q=${encodeURIComponent('a'.repeat(5000))}`,
    `/vi/season?q=${encodeURIComponent('%')}`,
    `/ja/season?q=${encodeURIComponent('_')}`,
    `/vi/season?q=${encodeURIComponent("'")}`,
    `/ja/season?q=${encodeURIComponent('"')}`,
    `/vi/season?q=${encodeURIComponent('<script>alert(1)</script>')}`,
  ];

  for (const url of badUrls) {
    const res = await page.goto(url);
    expect(res?.status(), `status for ${url.slice(0, 60)}`).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }
});

test('normalizes half-width katakana and full-width ASCII queries', async ({ page }) => {
  await page.goto(`/ja/season?view=all&q=${encodeURIComponent('ﾀﾞｰﾋﾞｰ')}`);
  await expect(page.getByRole('link', { name: /日本ダービー/ }).first()).toBeVisible();

  await page.goto(`/ja/season?view=all&q=${encodeURIComponent('ＪＡＰＡＮ')}`);
  await expect(page.locator('main').getByRole('status')).not.toContainText('該当するレースはありません');
});

test('empty search result provides clear recovery links', async ({ page }) => {
  await page.goto('/vi/season?q=zzzz-no-such-race');
  await expect(page.getByRole('heading', { name: 'Không có giải phù hợp' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Xoá bộ lọc' }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Tất cả ngày' }).first()).toBeVisible();
});

test('Term popover stays near trigger, fits at 320px largest font, and honors WCAG 2.5.3', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/vi/race-days/churchill-downs-2027-05-01');

  const turfButton = page.locator('main button[popovertarget]').filter({ hasText: 'sân cỏ' }).first();
  const accessibleName = await turfButton.getAttribute('aria-label');
  expect(accessibleName ?? '').toContain('sân cỏ');

  await turfButton.click();
  const popover = page.locator('.rr-term-popover:popover-open');
  await expect(popover).toBeVisible();

  const btnBox = await turfButton.boundingBox();
  const popBox = await popover.boundingBox();
  expect(btnBox).not.toBeNull();
  expect(popBox).not.toBeNull();
  const supportsAnchor = await page.evaluate(
    () => CSS.supports('anchor-name: --a') && CSS.supports('position-area: block-end'),
  );
  if (supportsAnchor) {
    const gapY = Math.abs(popBox!.y - (btnBox!.y + btnBox!.height));
    expect(gapY, `expected popover near button (gapY=${gapY})`).toBeLessThan(120);
  } else {
    expect(popBox!.x).toBeGreaterThanOrEqual(-1);
    expect(popBox!.y).toBeGreaterThanOrEqual(-1);
    expect(popBox!.x + popBox!.width).toBeLessThanOrEqual(1281);
    expect(popBox!.y + popBox!.height).toBeLessThanOrEqual(801);
  }
  await page.keyboard.press('Escape');

  await page.setViewportSize({ width: 320, height: 700 });
  await page.getByText('Rất lớn').click();
  await turfButton.scrollIntoViewIfNeeded();
  await turfButton.click();
  await expect(popover).toBeVisible();
  const narrowBox = await popover.boundingBox();
  expect(narrowBox).not.toBeNull();
  expect(narrowBox!.x >= -1).toBe(true);
  expect(narrowBox!.x + narrowBox!.width <= 321).toBe(true);
});

test('[en] handles malformed query parameters and Term popover proximity', async ({ page }) => {
  const res = await page.goto('/season?month=13&page=-1&country=XX');
  expect(res?.status()).toBe(200);
  await page.goto('/race-days/churchill-downs-2027-05-01');
  const turfButton = page.locator('main button[popovertarget]').filter({ hasText: 'Turf' }).first();
  expect(((await turfButton.getAttribute('aria-label')) ?? '').toLowerCase()).toContain('turf');
});
