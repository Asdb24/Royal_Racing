import { expect, test } from '@playwright/test';

test('item 1: venues list leads with active venues and supports Sort by Name across pages', async ({ page }) => {
  await page.goto('/venues');
  const firstItems = page.locator('main ul > li');
  await expect(firstItems.nth(0)).toContainText('Active');
  await expect(firstItems.nth(1)).toContainText('Active');
  await expect(firstItems.nth(2)).toContainText('Active');
  await expect(firstItems.nth(0)).not.toContainText('Closed');
  await expect(firstItems.nth(0)).toContainText(/upcoming graded race/i);
  await expect(firstItems.nth(0)).toContainText(/Next race day:/i);

  const sortSelect = page.getByLabel('Sort by');
  await sortSelect.selectOption('name');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page).toHaveURL(/sort=name/);
  await expect(page.locator('main ul > li h2').first()).toBeVisible();

  const firstNames = await page.locator('main ul > li h2').allInnerTexts();
  expect(firstNames.length).toBeGreaterThanOrEqual(2);
  expect(firstNames[0]!.localeCompare(firstNames[1]!, 'en')).toBeLessThanOrEqual(0);

  await page.getByRole('link', { name: 'Page 2' }).click();
  await expect(page).toHaveURL(/sort=name/);
  await expect(page).toHaveURL(/page=2/);
});

test('item 2: Tokyo upcoming race days show 6 enriched rows and collapse the rest in details', async ({ page }) => {
  await page.goto('/venues/tokyo');
  const section = page.locator('section[aria-labelledby="venue-upcoming-heading"]');
  const visibleRows = section.locator(':scope > ul > li');
  await expect(visibleRows).toHaveCount(6);
  await expect(visibleRows.first()).toContainText(/From ¥|¥/);
  await expect(visibleRows.first()).toContainText(/G1|G2|G3|L/);

  const details = section.locator(':scope > details');
  await expect(details).toHaveCount(1);
  const summary = details.locator('summary');
  await expect(summary).toContainText(/See all \d+ race days/);
  await summary.click();
  await expect(details).toHaveAttribute('open', '');
});

test('item 3: mobile 390x844 keeps search visible, collapses secondary filters, and shows first result', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });

  for (const url of ['/vi/venues', '/venues', '/horses'] as const) {
    await page.goto(url);
    await expect(page.getByRole('searchbox')).toBeVisible();
    const filterDetails = page.locator('form[role="search"] details');
    await expect(filterDetails).toHaveCount(1);
    expect(await filterDetails.getAttribute('open')).toBeNull();

    const firstResult = page.locator('main ul > li').first();
    await expect(firstResult).toBeVisible();
    const box = await firstResult.boundingBox();
    expect(box, `first result box on ${url}`).not.toBeNull();
    expect(box!.y, `first result top on ${url}`).toBeLessThan(844);
    expect(box!.y + box!.height, `first result bottom on ${url}`).toBeLessThanOrEqual(844);
  }

  await page.goto('/vi/venues?country=JP&surface=turf');
  const openedDetails = page.locator('form[role="search"] details');
  await expect(openedDetails).toHaveAttribute('open', '');
  await expect(openedDetails.locator('summary')).toContainText('(2)');
});

test('item 5: Obihiro timeline keeps at least 32px gap below filter chips', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/vi/venues/obihiro');
  const filterNav = page.getByRole('navigation', { name: 'Lọc dòng thời gian theo loại sự kiện' });
  const timeline = page.locator('.rr-timeline');
  const filterBox = await filterNav.boundingBox();
  const timelineBox = await timeline.boundingBox();
  expect(filterBox).not.toBeNull();
  expect(timelineBox).not.toBeNull();
  const gap = timelineBox!.y - (filterBox!.y + filterBox!.height);
  expect(gap).toBeGreaterThanOrEqual(32);
});

test('item 6: every visible text node in main is at least 16px', async ({ page }) => {
  const routes = [
    '/horses',
    '/horses/deep-impact',
    '/venues/tokyo',
    '/jockeys',
    '/ja/jockeys/yutaka-take',
    '/vi/venues/obihiro',
  ] as const;

  for (const width of [1440, 390] as const) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of routes) {
      await page.goto(route);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const tooSmall = await page.locator('main').evaluate((main) => {
        const found: Array<{ text: string; size: number; tag: string }> = [];
        const els = main.querySelectorAll('*');
        for (const el of els) {
          if (el.closest('svg') || el.classList.contains('sr-only')) continue;
          if (!el.checkVisibility()) continue;
          const hasDirectText = Array.from(el.childNodes).some(
            (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 0,
          );
          if (!hasDirectText) continue;
          const size = parseFloat(getComputedStyle(el).fontSize);
          if (size < 15.99) {
            found.push({
              tag: el.tagName.toLowerCase(),
              size: Math.round(size * 100) / 100,
              text: (el.textContent ?? '').trim().slice(0, 40),
            });
          }
        }
        return found;
      });
      expect(tooSmall, `sub-16px text on ${route} @${width}`).toEqual([]);
    }
  }
});

test('item 7: beginner-friendly horse sex, term beside label, single Ban-ei explanation', async ({ page }) => {
  await page.goto('/horses/deep-impact');
  await expect(page.locator('dl')).toContainText('Stallion (adult male)');

  await page.goto('/vi/venues/obihiro');
  const baneiText = await page.locator('main').innerText();
  const matches = baneiText.match(/xe trượt sắt nặng/g) ?? [];
  expect(matches.length).toBe(1);

  const specs = page.locator('section[aria-labelledby="venue-specs-heading"] dl');
  await expect(specs.locator('dt button[popovertarget]', { hasText: /chiều chạy/i })).toHaveCount(1);
  await expect(specs.locator('dd', { hasText: 'Đường thẳng' })).toHaveCount(1);
});

test('item 8: Japanese venue pages show Japanese prefectures and states', async ({ page }) => {
  await page.goto('/ja/venues/tokyo');
  await expect(page.locator('main')).toContainText('東京都');
  await expect(page.locator('main')).not.toContainText('Tokyo, 日本');

  await page.goto('/ja/venues/churchill-downs');
  await expect(page.locator('main')).toContainText('ケンタッキー州');
  await expect(page.locator('main')).not.toContainText('Kentucky, アメリカ');

  await page.goto('/ja/venues?country=JP');
  await expect(page.locator('main')).toContainText('東京都');
  await expect(page.locator('main')).not.toContainText('Tokyo, 日本');
});
