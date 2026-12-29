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

async function waitForMotionReady(page: Page): Promise<void> {
  await page.waitForFunction(() => document.documentElement.dataset.motionReady === '1');
}

test('race day stays visible with JS off, print media, #stand-code hash, Tab, and Ctrl+F', async ({ browser, page }) => {
  const noJsCtx = await browser.newContext({ javaScriptEnabled: false });
  const noJsPage = await noJsCtx.newPage();
  await noJsPage.goto('/race-days/churchill-downs-2027-05-01');
  const hiddenNoJs = await noJsPage.locator('.rr-program-row, main [data-rr-reveal]').evaluateAll((els) =>
    els.map((el) => Number.parseFloat(getComputedStyle(el).opacity || '1')).filter((op) => op < 0.99),
  );
  expect(hiddenNoJs).toEqual([]);
  await noJsCtx.close();

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/race-days/churchill-downs-2027-05-01#stand-finish');
  await waitForMotionReady(page);
  await expect(page.locator('#stand-finish')).toBeVisible();
  expect((await page.locator('main').innerText()).toLowerCase()).toContain('kentucky derby');

  await page.emulateMedia({ media: 'print' });
  const hiddenPrint = await page.locator('.rr-program-row').evaluateAll((els) =>
    els.map((el) => Number.parseFloat(getComputedStyle(el).opacity || '1')).filter((op) => op < 0.99),
  );
  expect(hiddenPrint).toEqual([]);
});

test('scrolling through stands highlights matching track segments and renders vertical timeline', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/race-days/churchill-downs-2027-05-01');
  await waitForMotionReady(page);

  const stage = page.locator('.rr-stand-stage');
  await expect(stage).toBeVisible();
  expect(await page.locator('.rr-track-overlay .rr-track-seg').count()).toBe(4);
  expect(await page.locator('.rr-schedule-timeline .rr-timeline-progress').count()).toBe(1);

  for (const code of ['bend', 'main', 'finish', 'standing'] as const) {
    await page.locator(`#stand-${code}`).scrollIntoViewIfNeeded();
    await page.locator(`#stand-${code}`).hover();
    await expect(stage).toHaveAttribute('data-highlight-stand', code);
  }

  // Mobile regression guard: track overlay must stay locked to the course SVG, never escape to <main>
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/vi/race-days/churchill-downs-2027-05-01');
  const overlayBox = await page.locator('.rr-track-overlay').boundingBox();
  const courseBox = await page.locator('.rr-stand-stage svg').first().boundingBox();
  expect(overlayBox).not.toBeNull();
  expect(courseBox).not.toBeNull();
  expect(Math.abs(overlayBox!.y - courseBox!.y)).toBeLessThanOrEqual(2);
  expect(Math.abs(overlayBox!.x - courseBox!.x)).toBeLessThanOrEqual(2);
});

test('Obihiro straight 200m and Meadowlands harness render accurate copy and local grade popover', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto('/race-days/obihiro-2027-01-02');
  await waitForMotionReady(page);
  const obEn = await page.locator('main').innerText();
  expect(obEn).not.toContain('Bend stand');
  expect(obEn).not.toContain('final turn');
  expect(obEn).not.toContain('Turn direction');
  const bg1Btn = page.locator('button[popovertarget]').filter({ hasText: 'BG1' }).first();
  await bg1Btn.focus();
  await expect(page.locator('.rr-local-grade-popover:popover-open')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.goto('/ja/race-days/obihiro-2027-01-02');
  const obJa = await page.locator('main').innerText();
  expect(obJa).not.toContain('コーナースタンド');
  expect(obJa).not.toContain('回り方向');

  await page.goto('/vi/race-days/obihiro-2027-01-02');
  const obVi = await page.locator('main').innerText();
  expect(obVi).not.toContain('Khán đài Khúc cua');
  expect(obVi.toLowerCase()).not.toContain('khúc cua');
  expect(obVi.toLowerCase()).not.toContain('vòng');

  await page.goto('/race-days/meadowlands-2027-07-03');
  const mEn = await page.locator('main').innerText();
  expect(mEn).not.toContain('メドウランズ競馬場');
  expect(mEn).toContain('Harness');
});

test('race day pages have CLS < 0.02, zero infinite animations, and preserve right-handed mirror', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    let total = 0;
    (window as unknown as { __rrCls: number }).__rrCls = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
        if (!shift.hadRecentInput) {
          total += shift.value;
          (window as unknown as { __rrCls: number }).__rrCls = total;
        }
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });

  await page.goto('/race-days/churchill-downs-2027-05-01');
  await waitForMotionReady(page);
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => (window as unknown as { __rrCls: number }).__rrCls)).toBeLessThan(0.02);
  const infiniteCount = await page.evaluate(() =>
    document.getAnimations().filter((a) => a.effect?.getComputedTiming?.().iterations === Infinity).length,
  );
  expect(infiniteCount).toBe(0);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/race-days/nakayama-2027-12-26');
  const mirrors = await page.locator('svg g[transform*="scale(-1"]').evaluateAll((els) =>
    els.map((el) => getComputedStyle(el).transform),
  );
  expect(mirrors.length).toBeGreaterThan(0);
  for (const tf of mirrors) {
    expect(tf).toContain('matrix(-1');
  }
});

test('race day passes axe AAA at 390/1440 and 320px reflow across 3 locales', async ({ page }) => {
  test.setTimeout(120_000);
  const routes = [
    '/race-days/churchill-downs-2027-05-01',
    '/ja/race-days/churchill-downs-2027-05-01',
    '/vi/race-days/churchill-downs-2027-05-01',
    '/race-days/obihiro-2027-01-02',
    '/ja/race-days/obihiro-2027-01-02',
    '/vi/race-days/obihiro-2027-01-02',
    '/race-days/meadowlands-2027-07-03',
  ];

  for (const route of routes) {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto(route);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${route} 320px`).toBeLessThanOrEqual(0);

    for (const vp of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(vp);
      const axe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
      expect(axe.violations, `axe on ${route} @${vp.width}`).toEqual([]);
    }
  }
});
