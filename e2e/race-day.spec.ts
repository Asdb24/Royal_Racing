import { mkdirSync } from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const AXE_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag2aaa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
  'best-practice',
] as const;

const SHOT_DIR =
  process.env.SCREENSHOT_DIR ||
  path.resolve(process.cwd(), 'test-results', 'p1-season-screenshots');

test('Churchill Downs Derby Day shows dual TZ, stand anchors, noindex, phase 3 note, and zero fake buy buttons', async ({ page }) => {
  await page.goto('/vi/race-days/churchill-downs-2027-05-01');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Kentucky Derby');
  await expect(page.getByText('05:57, 02/05')).toBeVisible();
  await expect(page.locator('#stand-bend')).toBeVisible();
  await expect(page.locator('#stand-main')).toBeVisible();
  await expect(page.locator('#stand-finish')).toBeVisible();
  await expect(page.locator('#stand-standing')).toBeVisible();
  await expect(page.getByText(/Mở bán khi có tài khoản/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Mua|Buy|Thanh toán|Checkout/i })).toHaveCount(0);

  const robots = await page.locator('meta[name="robots"]').getAttribute('content');
  expect(robots ?? '').toContain('noindex');
});

test('Tokyo Derby Day, peak day, all-tentative day, Indiana, and DST transition days render accurately', async ({ page }) => {
  await page.goto('/ja/race-days/tokyo-2027-05-30');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('日本ダービー');
  await expect(page.getByText('発走予定')).toBeVisible();
  await expect(page.getByText(/日本時間/)).toHaveCount(0);

  await page.goto('/vi/race-days/tokyo-2027-05-30');
  await expect(page.getByText(/08:00/)).toBeVisible();

  await page.goto('/vi/race-days/pimlico-2027-05-22');
  await expect(page.getByText(/11 giải/)).toBeVisible();

  await page.goto('/vi/race-days/belmont-park-2027-04-03');
  await expect(page.getByText('Dự kiến').first()).toBeVisible();
  await expect(page.getByText(/Tất cả giải trong ngày này đều đang ở lịch dự kiến/)).toBeVisible();

  await page.goto('/vi/race-days/horseshoe-indianapolis-2027-07-10');
  await expect(page.getByText('America/Indiana/Indianapolis')).toBeVisible();
  await expect(page.getByText(/EDT/)).toBeVisible();

  await page.goto('/vi/race-days/santa-anita-2027-03-14');
  await expect(page.getByText(/PDT/)).toBeVisible();
});

test('unknown race day returns localized 404 (ja, vi)', async ({ page }) => {
  for (const url of ['/ja/race-days/khong-co', '/vi/race-days/khong-co']) {
    const res = await page.goto(url);
    expect(res?.status()).toBe(404);
  }
});

test('race day pages work without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/ja/race-days/tokyo-2027-05-30');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('日本ダービー');
  await expect(page.locator('#stand-main')).toBeVisible();
  await context.close();
});

test('race day pages pass axe AAA, overflow, and capture screenshots (ja, vi)', async ({ page }) => {
  test.setTimeout(120_000);
  mkdirSync(SHOT_DIR, { recursive: true });
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  const cases = [
    { key: 'churchill-ja', url: '/ja/race-days/churchill-downs-2027-05-01' },
    { key: 'churchill-vi', url: '/vi/race-days/churchill-downs-2027-05-01' },
    { key: 'tokyo-ja', url: '/ja/race-days/tokyo-2027-05-30' },
    { key: 'tokyo-vi', url: '/vi/race-days/tokyo-2027-05-30' },
  ] as const;

  for (const item of cases) {
    await page.setViewportSize({ width: 1440, height: 900 });
    const res = await page.goto(item.url);
    expect(res?.status()).toBe(200);
    const bodyText = await page.locator('main').innerText();
    expect(bodyText, `leaked key on ${item.key}`).not.toMatch(/\b(?:common|season|raceDay)\.[a-zA-Z0-9_]+\b/);

    for (const width of [360, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `overflow on ${item.key} @${width}px`).toBeLessThanOrEqual(0);
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    const axe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
    expect(axe.violations, `axe on ${item.key}`).toEqual([]);

    await page.screenshot({ path: path.join(SHOT_DIR, `race-day-${item.key}-1440.png`), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(SHOT_DIR, `race-day-${item.key}-390.png`), fullPage: true });
  }
  expect(errors).toEqual([]);
});

test('[en] race day pages show imperial distance, dual TZ, 404, axe AAA, and screenshots', async ({ page }) => {
  test.setTimeout(90_000);
  mkdirSync(SHOT_DIR, { recursive: true });
  expect((await page.goto('/race-days/khong-co'))?.status()).toBe(404);
  await page.goto('/race-days/churchill-downs-2027-05-01');
  await expect(page.getByText('2,012 m (1 1/4 miles)')).toBeVisible();
  const axe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
  expect(axe.violations).toEqual([]);
  await page.screenshot({ path: path.join(SHOT_DIR, 'race-day-churchill-en-1440.png'), fullPage: true });
  await page.goto('/race-days/tokyo-2027-05-30');
  await expect(page.getByText(/21:00, May 29/)).toBeVisible();
  await page.screenshot({ path: path.join(SHOT_DIR, 'race-day-tokyo-en-1440.png'), fullPage: true });
});
