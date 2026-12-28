import { expect, test, type Page } from '@playwright/test';

async function waitForMotionReady(page: Page): Promise<void> {
  await page.waitForFunction(() => document.documentElement.dataset.motionReady === '1');
}

test('homepage has at most one pinned scene, real DB prices, and advances/reverses on scroll', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForMotionReady(page);

  const scenes = page.locator('[data-rr-scene="1"]');
  await expect(scenes).toHaveCount(1);

  const scene = scenes.first();
  const prices = await scene.locator('ol > li').allInnerTexts();
  expect(prices).toHaveLength(4);
  for (const text of prices) {
    expect(text).toMatch(/\$|¥/);
  }

  const bounds = await scene.evaluate((el) => ({
    top: el.getBoundingClientRect().top + window.scrollY,
    height: el.getBoundingClientRect().height,
  }));
  const travel = Math.max(1, bounds.height - 900);
  const visitedForward: number[] = [];
  for (const frac of [0.3, 0.55, 0.78, 0.96]) {
    await page.evaluate((y) => window.scrollTo(0, y), Math.round(bounds.top + travel * frac));
    await page.waitForTimeout(120);
    const activeIdx = await scene.locator('ol > li').evaluateAll((els) =>
      els.findIndex((el) => el.getAttribute('data-active') === 'true'),
    );
    visitedForward.push(activeIdx);
  }
  expect(new Set(visitedForward.filter((n) => n >= 0)).size).toBe(4);

  // Scroll back up to verify smooth reversal
  await page.evaluate((y) => window.scrollTo(0, y), Math.round(bounds.top + travel * 0.05));
  await page.waitForTimeout(120);
  const backIdx = await scene.locator('ol > li').evaluateAll((els) =>
    els.findIndex((el) => el.getAttribute('data-active') === 'true'),
  );
  expect(backIdx).toBe(-1);

  // Verify history spotlight uses self-drawing double rail and Churchill Downs dirt outer
  const railPaths = page.locator('section[aria-labelledby="home-history-heading"] .rr-history-rail-path');
  await expect(railPaths).toHaveCount(2);

  // Verify 3 bespoke how-to-buy illustrations render
  const howToSvgs = page.locator('#how-to-buy ol > li svg');
  await expect(howToSvgs).toHaveCount(3);
});

test('homepage shows all content with JS off, print media, and reduced motion', async ({
  browser,
}) => {
  const noJsCtx = await browser.newContext({ javaScriptEnabled: false });
  const noJsPage = await noJsCtx.newPage();
  await noJsPage.goto('/');
  const hiddenNoJs = await noJsPage
    .locator('[data-rr-reveal], .rr-history-rail-path, .rr-step-ticket, .rr-step-focus')
    .evaluateAll((els) =>
      els
        .map((el) => ({
          tag: el.tagName,
          opacity: Number.parseFloat(getComputedStyle(el).opacity || '1'),
          offset: Number.parseFloat(getComputedStyle(el).strokeDashoffset || '0'),
        }))
        .filter((item) => item.opacity < 0.99 || item.offset > 0.01),
    );
  expect(hiddenNoJs).toEqual([]);
  await noJsCtx.close();

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto('/');
  await waitForMotionReady(page);
  await page.emulateMedia({ media: 'print' });
  const hiddenPrint = await page
    .locator('[data-rr-reveal], .rr-history-rail-path, .rr-step-ticket, .rr-step-focus')
    .evaluateAll((els) =>
      els
        .map((el) => Number.parseFloat(getComputedStyle(el).opacity || '1'))
        .filter((op) => op < 0.99),
    );
  expect(hiddenPrint).toEqual([]);

  await page.emulateMedia({ media: 'screen', reducedMotion: 'reduce' });
  await page.waitForTimeout(100);
  const stickyPos = await page
    .locator('.rr-scroll-scene-sticky')
    .first()
    .evaluate((el) => getComputedStyle(el).position);
  expect(stickyPos).toBe('static');
  await ctx.close();
});

test('homepage scroll keeps CLS < 0.02 and <= 5% frames over 33ms under 4x CPU throttle', async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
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

  await page.goto('/', { waitUntil: 'networkidle' });
  await waitForMotionReady(page);

  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.waitForTimeout(200);

  const maxY = await page.evaluate(
    () => Math.max(0, document.documentElement.scrollHeight - window.innerHeight),
  );
  const metrics = await page.evaluate(
    async ({ span }) => {
      const frames = 90;
      const deltas: number[] = [];
      let last = performance.now();
      for (let i = 1; i <= frames; i += 1) {
        window.scrollTo(0, Math.round((span * i) / frames));
        await new Promise((r) => requestAnimationFrame(r));
        const now = performance.now();
        deltas.push(now - last);
        last = now;
      }
      const slow = deltas.filter((d) => d > 33).length;
      return {
        totalFrames: frames,
        slow,
        ratio: slow / deltas.length,
        maxDelta: Math.round(Math.max(...deltas)),
        cls: (window as unknown as { __rrCls: number }).__rrCls,
      };
    },
    { span: maxY },
  );

  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  console.log(
    `[perf:home-scroll-4x] frames=${metrics.totalFrames} slow=${metrics.slow} (${(metrics.ratio * 100).toFixed(2)}%) max=${metrics.maxDelta}ms CLS=${metrics.cls.toFixed(5)}`,
  );
  expect(metrics.cls).toBeLessThan(0.02);
  expect(metrics.ratio).toBeLessThanOrEqual(0.05);
});
