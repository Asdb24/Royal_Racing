import { expect, test } from '@playwright/test';

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx] ?? 0;
}

test('4x CPU throttle keeps under 5% of race frames above 33ms', async ({ page, context }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

  await page.goto('/?seed=20270501');
  await expect
    .poll(
      async () => Number((await page.getByTestId('race-stage').getAttribute('data-lead-distance')) ?? '0'),
      { timeout: 15_000 },
    )
    .toBeGreaterThan(150);

  const deltas = await page.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        const samples: number[] = [];
        let last = performance.now();
        const step = (now: number) => {
          samples.push(now - last);
          last = now;
          if (samples.length >= 150) {
            resolve(samples.slice(2));
            return;
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
  );

  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const sorted = [...deltas].sort((a, b) => a - b);
  const over33 = deltas.filter((d) => d > 33).length;
  const ratio = over33 / deltas.length;
  console.log(
    `[perf:4x-cpu] frames=${deltas.length} p50=${percentile(sorted, 50).toFixed(1)}ms p95=${percentile(sorted, 95).toFixed(1)}ms max=${(sorted[sorted.length - 1] ?? 0).toFixed(1)}ms over33=${over33} (${(ratio * 100).toFixed(2)}%)`,
  );
  expect(ratio).toBeLessThan(0.05);
});

test('CLS stays below 0.02 across all three locales at desktop and mobile', async ({ page }) => {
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

  const viewports = [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ] as const;

  for (const vp of viewports) {
    await page.setViewportSize(vp);
    for (const path of ['/', '/ja', '/vi'] as const) {
      await page.goto(path, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      const cls = await page.evaluate(() => (window as unknown as { __rrCls: number }).__rrCls);
      console.log(`[perf:cls] ${path} @${vp.width}x${vp.height} CLS=${cls.toFixed(5)}`);
      expect(cls, `CLS on ${path} @${vp.width}`).toBeLessThan(0.02);
    }
  }
});

test('4G emulated LCP median of 5 runs is under 2500ms', async ({ browser }) => {
  test.setTimeout(90_000);
  // Warm route compilation once in dev mode before measuring 5 cold 4G loads
  const warmCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const warmPage = await warmCtx.newPage();
  await warmPage.goto('/', { waitUntil: 'load' });
  await warmCtx.close();

  const runs: number[] = [];

  for (let i = 0; i < 5; i += 1) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
      latency: 150,
    });
    await page.addInitScript(() => {
      (window as unknown as { __rrLcp: number }).__rrLcp = 0;
      new PerformanceObserver((list) => {
        const entries = list.getEntries();
        const last = entries[entries.length - 1];
        if (last) (window as unknown as { __rrLcp: number }).__rrLcp = last.startTime;
      }).observe({ type: 'largest-contentful-paint', buffered: true });
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => (window as unknown as { __rrLcp: number }).__rrLcp > 0,
      { timeout: 15_000 },
    );
    await page.waitForTimeout(300);
    const lcp = await page.evaluate(() => (window as unknown as { __rrLcp: number }).__rrLcp);
    runs.push(Math.round(lcp));
    await context.close();
  }

  const sorted = [...runs].sort((a, b) => a - b);
  const median = sorted[2] ?? 0;
  console.log(`[perf:4g-lcp] runs=${runs.join(',')}ms median=${median}ms`);
  expect(median).toBeGreaterThan(0);
  expect(median).toBeLessThan(2500);
});
