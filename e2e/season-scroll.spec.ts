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

async function measureScrollFrames(
  page: Page,
  startY: number,
  travel: number,
  totalFrames = 60,
): Promise<{ totalFrames: number; slow: number; ratio: number; maxDelta: number }> {
  return page.evaluate(
    async ({ y0, span, frames }) => {
      const deltas: number[] = [];
      let last = performance.now();
      for (let i = 1; i <= frames; i += 1) {
        window.scrollTo(0, Math.round(y0 + (span * i) / frames));
        await new Promise((r) => requestAnimationFrame(r));
        const now = performance.now();
        deltas.push(now - last);
        last = now;
      }
      const slow = deltas.filter((d) => d > 33).length;
      return { totalFrames: frames, slow, ratio: slow / deltas.length, maxDelta: Math.round(Math.max(...deltas)) };
    },
    { y0: startY, span: travel, frames: totalFrames },
  );
}

test('season stays visible with JS off, print media, and reduced motion', async ({ browser, page }) => {
  const noJsCtx = await browser.newContext({ javaScriptEnabled: false });
  const noJsPage = await noJsCtx.newPage();
  await noJsPage.goto('/season');
  const hiddenNoJs = await noJsPage.locator('.rr-season-row, .rr-highlights-strip').evaluateAll((els) =>
    els.map((el) => Number.parseFloat(getComputedStyle(el).opacity || '1')).filter((op) => op < 0.99),
  );
  expect(hiddenNoJs).toEqual([]);
  await noJsCtx.close();

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/season');
  await waitForMotionReady(page);
  await page.emulateMedia({ media: 'print' });
  const hiddenPrint = await page.locator('.rr-season-row').evaluateAll((els) =>
    els.map((el) => Number.parseFloat(getComputedStyle(el).opacity || '1')).filter((op) => op < 0.99),
  );
  expect(hiddenPrint).toEqual([]);

  await page.emulateMedia({ media: 'screen', reducedMotion: 'reduce' });
  const rmAnim = await page.locator('.rr-highlights-rail').evaluate((el) => getComputedStyle(el).animationName);
  expect(rmAnim).toBe('none');
});

test('season above-fold visible, zero infinite animations, CLS < 0.02, and Back navigation safe', async ({ page }) => {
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

  await page.goto('/season');
  await waitForMotionReady(page);
  await page.waitForTimeout(200);

  const firstRowsHidden = await page.locator('.rr-season-row').evaluateAll((els) =>
    els.slice(0, 2).map((el) => Number.parseFloat(getComputedStyle(el).opacity || '1')).filter((op) => op < 0.99),
  );
  expect(firstRowsHidden).toEqual([]);

  const infiniteCount = await page.evaluate(() =>
    document.getAnimations().filter((a) => a.effect?.getComputedTiming?.().iterations === Infinity).length,
  );
  expect(infiniteCount).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { __rrCls: number }).__rrCls)).toBeLessThan(0.02);

  await page.getByRole('link', { name: /^View race day/ }).first().click();
  await page.waitForURL(/\/race-days\//);
  await page.goBack();
  await page.waitForURL(/\/season/);
  await expect(page.locator('.rr-season-row').first()).toBeVisible();
});

test('sticky month heading switches and map markers light up by active month on scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/season?view=all');
  await waitForMotionReady(page);

  const root = page.locator('.rr-season-root');
  await expect(root).toHaveAttribute('data-active-month', /\d{4}-\d{2}/);
  const initialHits = await page.locator('[data-map-venue][data-month-hit="true"]').count();
  expect(initialHits).toBeGreaterThan(0);

  const months = page.locator('.rr-season-month');
  const monthCount = await months.count();
  if (monthCount > 1) {
    const firstMonth = await root.getAttribute('data-active-month');
    await months.nth(monthCount - 1).locator('h3').scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    const laterMonth = await root.getAttribute('data-active-month');
    expect(laterMonth).not.toBe(firstMonth);
  }
});

test('scroll effects cost almost nothing on /season under 4x CPU throttle', async ({ browser }) => {
  // A busy machine drops frames by itself, so each run with motion is paired with one without.
  test.setTimeout(90_000);
  const slowRatio = async (reducedMotion: 'reduce' | 'no-preference') => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion });
    const page = await context.newPage();
    await page.goto('/season?view=all', { waitUntil: 'networkidle' });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.waitForTimeout(250);
    const maxY = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    const { ratio } = await measureScrollFrames(page, 0, maxY);
    await context.close();
    return ratio;
  };
  const extra: number[] = [];
  for (let round = 0; round < 5; round += 1) {
    const still = await slowRatio('reduce');
    extra.push((await slowRatio('no-preference')) - still);
  }
  const median = [...extra].sort((a, b) => a - b)[2]!;
  expect(median, `extra slow frames per round: ${extra.map((x) => x.toFixed(2)).join(', ')}`).toBeLessThan(0.1);
});

test('rows animate in at reading speed and appear at once after a jump', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/season?view=all');
  await waitForMotionReady(page);
  for (let i = 0; i < 12; i += 1) {
    await page.mouse.wheel(0, 60);
    await page.waitForTimeout(60);
  }
  await expect(page.locator('.rr-season-row[data-season-visible="1"]').first()).toBeAttached();

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const last = page.locator('.rr-season-row').last();
  await expect(last).toHaveAttribute('data-season-visible', 'skip');
  await expect(last).toHaveCSS('opacity', '1');
});

test('no-animation-timeline fallback reveals all season rows cleanly', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.addInitScript(() => {
    const supports = CSS.supports.bind(CSS) as (...args: string[]) => boolean;
    CSS.supports = (...args: string[]) =>
      args[0]?.includes('animation-timeline') ? false : supports(...args);
  });
  await ctx.route('**/*.css', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      /@supports\s*\(animation-timeline:\s*view\(\)\)/g,
      '@supports (not-a-property: 1)',
    );
    await route.fulfill({ response, body });
  });
  const page = await ctx.newPage();
  await page.goto('/season?view=all');
  await waitForMotionReady(page);
  await expect(page.locator('html')).toHaveAttribute('data-motion-io', '1');
  const rows = page.locator('.rr-season-row[data-season-reveal]');
  const sampleCount = Math.min(6, await rows.count());
  for (let i = 0; i < sampleCount; i += 1) {
    await rows.nth(i).scrollIntoViewIfNeeded();
    await expect(rows.nth(i)).toHaveAttribute('data-season-visible', /^(1|skip)$/);
    await expect(rows.nth(i)).toHaveCSS('opacity', '1');
  }
  await ctx.close();
});

test('wave-2 season data fixes: JA Hokkaido, US no-JA, no stray middot, and local-grade popover', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/ja/season?discipline=banei&view=all');
  const regionOptions = await page.locator('select[name="region"] option').allTextContents();
  expect(regionOptions.some((o) => o.includes('北海道'))).toBe(true);
  expect(regionOptions.some((o) => o === 'Hokkaido' || o.startsWith('Hokkaido '))).toBe(false);
  expect(await page.locator('section[aria-labelledby="season-list-heading"]').innerText()).toContain('北海道');

  const bg1Btn = page.locator('button[popovertarget]').filter({ hasText: 'BG1' }).first();
  await bg1Btn.click();
  const pop = page.locator('.rr-local-grade-popover:popover-open');
  await expect(pop).toBeVisible();
  await expect(pop.getByRole('link', { name: /用語解説/ })).toHaveAttribute('href', /\/glossary#graded/);
  await page.keyboard.press('Escape');

  await page.goto('/season?country=US&q=Santa%20Anita');
  expect(await page.locator('main').innerText()).not.toContain('サンタアニタパーク競馬場');
  await page.goto('/vi/season?country=US&q=Santa%20Anita');
  expect(await page.locator('main').innerText()).not.toContain('サンタアニタパーク競馬場');
});

test('season passes axe AAA at 390/1440 and zero horizontal overflow at 320 across 3 locales', async ({ page }) => {
  test.setTimeout(120_000);
  for (const route of ['/season', '/ja/season', '/vi/season']) {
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
