import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const AXE_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag2aaa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
  'best-practice',
] as const;

const leadDistance = async (page: Page): Promise<number> => {
  const raw = await page.getByTestId('race-stage').getAttribute('data-lead-distance');
  return Number(raw ?? '0');
};

async function waitForHydration(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const stage = document.querySelector('[data-testid="race-stage"]');
    return stage !== null && Object.keys(stage).some((k) => k.startsWith('__reactProps'));
  });
}

test('cuộc đua tự chạy và tạm dừng được', async ({ page }) => {
  await page.goto('/');
  await waitForHydration(page);
  await expect.poll(() => leadDistance(page), { timeout: 12_000 }).toBeGreaterThan(200);

  await page.getByRole('button', { name: 'Pause the race' }).click();
  await expect(page.getByRole('button', { name: 'Watch the race' })).toBeVisible();
  const pausedAt = await leadDistance(page);
  await page.waitForTimeout(500);
  expect(await leadDistance(page)).toBe(pausedAt);

  await page.getByRole('button', { name: 'Watch the race' }).click();
  await expect.poll(() => leadDistance(page), { timeout: 8_000 }).toBeGreaterThan(pausedAt);
});

test('tôn trọng giảm chuyển động của máy và tuỳ chọn tắt chuyển động', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await waitForHydration(page);

  await expect.poll(() => leadDistance(page), { timeout: 8_000 }).toBeGreaterThan(200);
  const initial = await leadDistance(page);
  await page.waitForTimeout(500);
  expect(await leadDistance(page)).toBe(initial);

  // Verify RankBoard tiles do NOT collapse under reduced motion
  const tileLefts = await page
    .locator('[data-testid="race-stage"] i')
    .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
  expect(tileLefts).toHaveLength(8);
  expect(new Set(tileLefts).size).toBe(8);

  await page.getByRole('button', { name: 'Watch the race' }).click();
  await expect.poll(() => leadDistance(page), { timeout: 8_000 }).not.toBe(initial);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.getByText('Stop motion').click();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'off');
  await expect(page.getByRole('button', { name: 'Watch the race' })).toBeVisible();
});

test('dừng khi cuộn khỏi màn hình và chạy tiếp khi cuộn lại', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');
  await waitForHydration(page);
  await expect.poll(() => leadDistance(page), { timeout: 12_000 }).toBeGreaterThan(200);

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(250);
  const offA = await leadDistance(page);
  await page.waitForTimeout(600);
  const offB = await leadDistance(page);
  expect(offB).toBe(offA);

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => leadDistance(page), { timeout: 8_000 }).toBeGreaterThan(offB);
});

test('dừng khi đổi tab và tiếp tục từ chỗ cũ không nhảy tới đích', async ({ page }) => {
  await page.goto('/');
  await waitForHydration(page);
  await expect.poll(() => leadDistance(page), { timeout: 12_000 }).toBeGreaterThan(200);

  const beforeHide = await leadDistance(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(700);
  const duringHide = await leadDistance(page);
  expect(duringHide - beforeHide).toBeLessThan(80);

  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(250);
  const afterShow = await leadDistance(page);
  expect(afterShow - duringHide).toBeLessThan(120);
  await expect(page.getByTestId('race-stage')).not.toHaveAttribute('data-phase', 'finished');
});

test('đổi sang Arima Kinen chạy thuận chiều trên cỏ và bấm khán đài mở đúng neo', async ({ page }) => {
  await page.goto('/');
  await waitForHydration(page);
  await page.getByRole('button', { name: /Arima Kinen/ }).click();

  const stage = page.getByTestId('race-stage');
  await expect(stage).toHaveAttribute('data-direction', 'right');
  await expect(stage).toHaveAttribute('data-surface', 'turf');
  await expect(stage).toHaveAttribute('data-country', 'JP');
  await expect(stage.getByRole('link', { name: /Main stand/ })).toContainText('¥12,000');

  await stage.getByRole('link', { name: /Main stand/ }).click();
  await expect(page).toHaveURL(/\/race-days\/nakayama-\d{4}-\d{2}-\d{2}\?stand=main#stand-main$/);
  await expect(page.getByRole('radio', { name: /^Main stand/ })).toBeChecked();
});

test('bộ lọc quốc gia chạy không cần JavaScript và chịu được tham số lạ', async ({ browser }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();
  const res = await page.goto('/?country=XX&seed=notanumber');
  expect(res?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  await page.getByRole('navigation', { name: 'Filter featured races by country' }).getByRole('link', { name: 'Japan' }).click();
  await expect(page).toHaveURL('/?country=JP');
  const featured = page.locator('section[aria-labelledby="featured-race-days-heading"]');
  await expect(featured.getByText('Arima Kinen')).toBeVisible();
  await expect(featured.getByText('Kentucky Derby')).toHaveCount(0);
  await ctx.close();
});

test('mô tả cảnh rõ ràng, canvas aria-hidden, chỉ thông báo con về nhất', async ({ page }) => {
  test.setTimeout(70_000);
  await page.goto('/?seed=20270501');
  await waitForHydration(page);

  const stage = page.getByTestId('race-stage');
  await expect(stage.locator('canvas')).toHaveAttribute('aria-hidden', 'true');
  await expect(stage).toContainText(/Simulated dirt race at Churchill Downs running counter-clockwise with 8 horses:/);

  const liveRegion = stage.locator('[role="status"][aria-live="polite"]');
  await expect(liveRegion).toHaveText('');

  await expect(stage).toHaveAttribute('data-phase', 'finished', { timeout: 55_000 });
  await expect(liveRegion).toContainText(/#\d+ .+ crossed the finish line first\./);
});

test('mở trang có đường rào tự vẽ một lần mỗi lượt vào, chữ và nút dùng được ngay', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByTestId('race-stage').getByRole('link', { name: 'Choose seats' })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('rr_track_drawn'))).toBe('1');
});

test('mở và đóng popover thuật ngữ bằng bàn phím', async ({ page }) => {
  await page.goto('/');
  await waitForHydration(page);
  const trigger = page.getByRole('button', { name: 'Explain G1' });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const region = page.getByRole('region', { name: 'G1' });
  await expect(region).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(region).toBeHidden();
});

test('ba ngôn ngữ ở 360, 768, 1440px sạch axe AAA, không tràn ngang, đủ 44px, không lỗi console', async ({ page }) => {
  test.setTimeout(90_000);
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(String(err)));

  const routes = ['/', '/ja', '/vi'] as const;
  const viewports = [
    { width: 360, height: 800 },
    { width: 768, height: 900 },
    { width: 1440, height: 900 },
  ] as const;

  for (const path of routes) {
    for (const vp of viewports) {
      await page.setViewportSize(vp);
      await page.goto(path);
      await waitForHydration(page);
      await expect.poll(() => leadDistance(page), { timeout: 10_000 }).toBeGreaterThan(0);

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `overflow on ${path} @${vp.width}`).toBeLessThanOrEqual(0);

      const bodyText = await page.locator('body').innerText();
      expect(bodyText, `leaked translation key on ${path}`).not.toMatch(/\bhome\.[a-zA-Z]+\b/);

      const smallTargets = await page
        .locator('main a:not(.sr-only), main button:not(.sr-only)')
        .evaluateAll((els) =>
          els
            .filter((el) => el.checkVisibility())
            .map((el) => {
              const r = el.getBoundingClientRect();
              return { text: el.textContent?.trim() ?? '', w: Math.round(r.width), h: Math.round(r.height) };
            })
            .filter((item) => item.w < 44 || item.h < 44),
        );
      expect(smallTargets, `small targets on ${path} @${vp.width}`).toEqual([]);

      const axe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
      expect(axe.violations, `axe violations on ${path} @${vp.width}`).toEqual([]);
    }
  }

  expect(consoleErrors, 'console/page errors').toEqual([]);
});
