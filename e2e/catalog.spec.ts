import { expect, test } from '@playwright/test';

test('Nakayama timeline is chronological with at least 8 events and sticky year bar', async ({ page }) => {
  await page.goto('/venues/nakayama');
  const years = await page.getByTestId('event-year').allInnerTexts();
  const parsed = years.map(Number);
  expect(parsed).toEqual([...parsed].sort((a, b) => a - b));
  expect(parsed.length).toBeGreaterThanOrEqual(8);
  await expect(page.getByRole('navigation', { name: 'Jump to a year in the timeline' })).toBeVisible();
  await expect(page.locator('.rr-timeline-decades')).toHaveCount(0);
});

test('Belmont Park gives every event a source link and supports kind filtering', async ({ page }) => {
  await page.goto('/venues/belmont-park');
  const eventCount = await page.getByTestId('event-year').count();
  const timelineSources = await page.locator('.rr-timeline').getByRole('link', { name: /^Source:/ }).count();
  expect(timelineSources).toBe(eventCount);

  await page.goto('/venues/belmont-park?kind=shock');
  await expect(page.locator('.rr-timeline').getByText('Ruffian').first()).toBeVisible();
  const shockCount = await page.getByTestId('event-year').count();
  expect(shockCount).toBeGreaterThanOrEqual(1);
  expect(shockCount).toBeLessThan(eventCount);
});

test('timeline details expand in place and link horses with silks', async ({ page }) => {
  await page.goto('/venues/belmont-park');
  const summary = page.locator('.rr-timeline details summary').first();
  await expect(summary).toBeVisible();
  await summary.click();
  await expect(page.locator('.rr-timeline details').first()).toHaveAttribute('open', '');

  await page.locator('.rr-timeline').getByRole('link', { name: /Secretariat/ }).first().click();
  await expect(page).toHaveURL(/\/horses\/secretariat$/);
  await expect(page.getByRole('heading', { level: 1, name: /Secretariat/ })).toBeVisible();
});

test('Himeji clearly indicates history is still being expanded and hides decade index', async ({ page }) => {
  await page.goto('/vi/venues/himeji');
  await expect(page.getByText('Lịch sử đang được bổ sung')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Chuyển nhanh theo thập niên' })).toHaveCount(0);
});

test('horses list filters and sorts via URL and excludes Secretariat under JP', async ({ page }) => {
  await page.goto('/horses?country=JP&sort=wins');
  await expect(page.getByRole('link', { name: /Secretariat/ })).toHaveCount(0);
  await expect(page.getByText(/illustrative/i).first()).toBeVisible();

  await page.getByRole('link', { name: /Deep Impact/ }).first().click();
  await expect(page).toHaveURL(/\/horses\/deep-impact$/);
  await expect(page.getByText('Illustrative racing silks').first()).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Major titles' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Associated jockeys' })).toBeVisible();
});

test('venues filter by country, status, surface, and search', async ({ page }) => {
  await page.goto('/venues');
  await page.getByLabel('Country').selectOption('JP');
  await page.getByLabel('Surface').selectOption('turf');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page).toHaveURL(/country=JP/);
  await expect(page).toHaveURL(/surface=turf/);
  await expect(page.getByRole('link', { name: /Tokyo Racecourse/ })).toBeVisible();

  await page.goto('/venues?q=Obihiro');
  await expect(page.getByRole('link', { name: /Obihiro Racecourse/ })).toBeVisible();

  await page.getByRole('link', { name: 'Clear filters' }).click();
  await expect(page).toHaveURL(/\/venues$/);
  await expect(page.getByLabel('Search by name')).toHaveValue('');
});

test('jockeys list and detail show featured mount illustrative silk attribution', async ({ page }) => {
  await page.goto('/jockeys?country=JP&q=Yutaka');
  await expect(page.getByText(/illustrative silks/i).first()).toBeVisible();
  await page.getByRole('link', { name: /Yutaka Take/ }).click();
  await expect(page).toHaveURL(/\/jockeys\/yutaka-take$/);
  await expect(page.getByText(/Illustrative silks \(/)).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Notable mounts' })).toBeVisible();
});

test('filters, timeline details, and pagination work without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();

  await page.goto('/ja/venues');
  await page.getByLabel('開催状況').selectOption('closed');
  await page.getByRole('button', { name: '絞り込む' }).click();
  await expect(page).toHaveURL(/\/ja\/venues\?.*status=closed/);

  await page.goto('/vi/venues/belmont-park');
  await page.locator('.rr-timeline details summary').first().click();
  await expect(page.locator('.rr-timeline details').first()).toHaveAttribute('open', '');
  await page.getByRole('link', { name: /^Chấn động/ }).click();
  await expect(page).toHaveURL(/\/vi\/venues\/belmont-park\?kind=shock/);

  await page.goto('/en/horses');
  const nextLink = page.getByRole('link', { name: 'Next' });
  if ((await nextLink.count()) > 0) {
    await nextLink.click();
    await expect(page).toHaveURL(/\/horses\?page=2/);
  }
  await context.close();
});

test('returns 404 for unknown venue, horse, and jockey slugs across locales', async ({ page }) => {
  for (const path of [
    '/venues/does-not-exist',
    '/ja/venues/does-not-exist',
    '/vi/horses/does-not-exist',
    '/jockeys/does-not-exist',
  ] as const) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
  }
});

test('reduced motion disables timeline rail animation and supports list-detail-back flow', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/venues?country=JP');
  await page.getByRole('link', { name: /Tokyo Racecourse/ }).first().click();
  await expect(page).toHaveURL(/\/venues\/tokyo$/);

  const animName = await page.locator('.rr-timeline').evaluate((el) => getComputedStyle(el, '::before').animationName);
  expect(animName).toBe('none');

  await page.getByRole('link', { name: 'All racecourses' }).click();
  await expect(page).toHaveURL(/\/venues$/);
});
