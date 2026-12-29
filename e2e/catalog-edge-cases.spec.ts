import { expect, test } from '@playwright/test';

test('longest venue name has no horizontal overflow across viewports', async ({ page }) => {
  for (const width of [360, 390, 768, 1440] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/venues/mahoning-valley');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Mahoning Valley');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `mahoning-valley overflow @${width}`).toBeLessThanOrEqual(0);
  }
});

test('venue and horse without Japanese names fall back to English with lang=en', async ({ page }) => {
  await page.goto('/ja/venues/arizona-downs');
  const venueHeading = page.getByRole('heading', { level: 1 });
  await expect(venueHeading.locator('[lang="en"]')).toContainText('Arizona Downs');

  await page.goto('/ja/horses/deterministic');
  const horseHeading = page.getByRole('heading', { level: 1 });
  await expect(horseHeading.locator('[lang="en"]')).toContainText('Deterministic');
});

test('closed venue is clearly labeled closed and preserves full history', async ({ page }) => {
  await page.goto('/venues/hialeah-park');
  await expect(page.getByText('This racecourse is closed', { exact: true })).toBeVisible();
  await expect(page.getByText('No upcoming race days because this racecourse is closed.')).toBeVisible();
  expect(await page.getByTestId('event-year').count()).toBeGreaterThanOrEqual(1);
});

test('Obihiro shows straight Ban-ei track diagram and 200 m course length', async ({ page }) => {
  await page.goto('/venues/obihiro');
  await expect(page.getByText("200 m straight Ban'ei course with two hills").first()).toBeVisible();
  await expect(page.getByText('Course length')).toBeVisible();
  await expect(page.getByText('200 m', { exact: true })).toBeVisible();
  const upcoming = page.locator('section[aria-labelledby="venue-upcoming-heading"]');
  await expect(upcoming.locator('a[href^="/race-days/obihiro-"]').first()).toBeVisible();
});

test('harness venue explains harness racing plainly', async ({ page }) => {
  await page.goto('/venues/oak-grove');
  await expect(page.getByText('Harness racing').first()).toBeVisible();
  await expect(page.getByText(/two-wheeled sulky/i).first()).toBeVisible();
});

test('Haru Urara is presented warmly and respectfully in all three languages', async ({ page }) => {
  const cases = [
    { path: '/horses/haru-urara', text: 'A beloved runner without a win', record: '0 wins in 113 starts' },
    { path: '/ja/horses/haru-urara', text: '未勝利のまま愛された一頭', record: '113戦0勝' },
    { path: '/vi/horses/haru-urara', text: 'Ngựa đua được yêu mến dù chưa từng thắng', record: '0 thắng / 113 trận' },
  ] as const;

  for (const item of cases) {
    await page.goto(item.path);
    await expect(page.getByText(item.text)).toBeVisible();
    await expect(page.getByText(item.record, { exact: true })).toBeVisible();
  }
});

test('single-event and zero-event venues render cleanly with incomplete history notice', async ({ page }) => {
  await page.goto('/venues/tioga-downs');
  await expect(page.getByText('History is still being expanded')).toBeVisible();
  expect(await page.getByTestId('event-year').count()).toBe(1);

  await page.goto('/venues/will-rogers-downs');
  await expect(page.getByText(/No verified historical events/i)).toBeVisible();
  expect(await page.getByTestId('event-year').count()).toBe(0);
});

test('malformed query params and SQL wildcard inputs return 200 safely', async ({ page }) => {
  const urls = [
    '/venues?country=XX&region=Mars&status=broken&surface=lava&page=-999&q=%3Cscript%3Ealert(1)%3C%2Fscript%3E',
    '/venues?country=JP&region=Kentucky',
    '/venues?q=%25_\\',
    '/venues/belmont-park?kind=invalid',
    '/horses?country=ZZ&status=none&legend=nope&sort=hack&page=abc&q=%25%00',
    '/jockeys?country=YY&page=-1&q=_%00',
  ];

  for (const url of urls) {
    const res = await page.goto(url);
    expect(res?.status(), url).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }
  const nullSlugRes = await page.goto('/venues/tokyo%00');
  expect(nullSlugRes?.status()).toBe(404);
});
