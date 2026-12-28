import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const DEV_MODE = process.env.E2E_DEV_MODE === '1';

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

test('never loses content when JavaScript is disabled', async ({ browser }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();
  const routes = DEV_MODE ? ['/help', '/glossary', '/accessibility', '/dev/components'] : ['/help', '/glossary', '/accessibility'];

  for (const route of routes) {
    await page.goto(route);
    const hidden = await page.locator('[data-rr-reveal], [data-rr-split] .rr-split-line').evaluateAll((els) =>
      els
        .map((el) => ({ tag: el.tagName, opacity: Number.parseFloat(getComputedStyle(el).opacity || '1') }))
        .filter((item) => item.opacity < 0.99),
    );
    expect(hidden, `hidden elements without JS on ${route}`).toEqual([]);
  }
  await ctx.close();
});

test('never loses content in print media', async ({ page }) => {
  await page.goto(DEV_MODE ? '/dev/components' : '/glossary');
  await waitForMotionReady(page);
  await page.emulateMedia({ media: 'print' });

  const hidden = await page
    .locator('[data-rr-reveal], [data-rr-split] .rr-split-line, [data-rr-parallax]')
    .evaluateAll((els) =>
      els
        .map((el) => ({ text: el.textContent?.slice(0, 30) ?? '', opacity: Number.parseFloat(getComputedStyle(el).opacity || '1') }))
        .filter((item) => item.opacity < 0.99),
    );
  expect(hidden).toEqual([]);
});

test('never loses content for #hash targets, Tab focus, Ctrl+F text, and Back navigation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  await page.goto('/glossary#furlong');
  await waitForMotionReady(page);
  await expect(page.locator('#furlong')).toBeVisible();
  expect(Number.parseFloat(await page.locator('#furlong').evaluate((el) => getComputedStyle(el).opacity))).toBe(1);

  await page.goto('/glossary#photoFinish');
  await waitForMotionReady(page);
  const photoOpacity = await page.locator('#photoFinish').evaluate((el) => getComputedStyle(el).opacity);
  expect(Number.parseFloat(photoOpacity)).toBe(1);

  const foundText = await page.locator('main').innerText();
  expect(foundText.toLowerCase()).toContain('photo finish');

  await page.locator('#photoFinish').evaluate((el) => el.scrollIntoView());
  await page.getByRole('link', { name: 'Home' }).last().focus();
  await expect(page.getByRole('link', { name: 'Home' }).last()).toBeFocused();

  await page.goto('/help');
  await waitForMotionReady(page);
  await page.getByRole('contentinfo').getByRole('link', { name: 'Glossary' }).click();
  await expect(page).toHaveURL('/glossary');
  await page.goBack();
  await expect(page).toHaveURL('/help');
  const helpVisible = await page.locator('main [data-rr-reveal]').evaluateAll((els) =>
    els.every((el) => el.checkVisibility()),
  );
  expect(helpVisible).toBe(true);
});

test('above-the-fold stays visible immediately, zero infinite animations, CLS < 0.02', async ({
  page,
}) => {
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

  await page.goto(DEV_MODE ? '/dev/components' : '/help');
  await waitForMotionReady(page);
  await page.waitForTimeout(200);

  const aboveFoldHidden = await page.locator('main h1, main p').evaluateAll((els) =>
    els
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= window.innerHeight;
      })
      .map((el) => Number.parseFloat(getComputedStyle(el).opacity || '1'))
      .filter((op) => op < 0.99),
  );
  expect(aboveFoldHidden).toEqual([]);

  const infiniteCount = await page.evaluate(() =>
    document.getAnimations().filter((anim) => {
      const timing = anim.effect?.getComputedTiming?.();
      return timing?.iterations === Infinity;
    }).length,
  );
  expect(infiniteCount).toBe(0);

  const cls = await page.evaluate(() => (window as unknown as { __rrCls: number }).__rrCls);
  expect(cls).toBeLessThan(0.02);
});

test('Stop motion toggle and prefers-reduced-motion disable motion immediately without reload', async ({
  page,
}) => {
  test.skip(!DEV_MODE, 'Needs /dev/components motion showcase');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dev/components');
  await waitForMotionReady(page);

  const scene = page.locator('[data-rr-scene="1"]').first();
  const pinnedHeight = await scene.evaluate((el) => el.getBoundingClientRect().height);
  expect(pinnedHeight).toBeGreaterThan(1000);

  await page.getByText('Stop motion').click();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'off');
  const staticHeight = await scene.evaluate((el) => el.getBoundingClientRect().height);
  expect(staticHeight).toBeLessThan(pinnedHeight);

  const stickyPos = await scene
    .locator('.rr-scroll-scene-sticky')
    .evaluate((el) => getComputedStyle(el).position);
  expect(stickyPos).toBe('static');

  await page.getByText('Stop motion').click();
  await expect(page.locator('html')).not.toHaveAttribute('data-motion', 'off');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(100);
  const rmPos = await scene
    .locator('.rr-scroll-scene-sticky')
    .evaluate((el) => getComputedStyle(el).position);
  expect(rmPos).toBe('static');

  // Regression guard (P0): reduced-motion CSS must NEVER strip SVG mirror transform on right-handed courses
  const mirroredGroups = await page.locator('svg g[transform*="scale(-1"]').evaluateAll((els) =>
    els.map((el) => getComputedStyle(el).transform),
  );
  expect(mirroredGroups.length).toBeGreaterThan(0);
  for (const tf of mirroredGroups) {
    expect(tf, 'right-handed course mirror transform preserved').toContain('matrix(-1');
  }
});

test('scrolling 0%->100%->0% in 10% steps shows zero blank viewport blocks and advances CourseScrollScene', async ({
  page,
}) => {
  test.skip(!DEV_MODE, 'Needs /dev/components motion showcase');
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dev/components');
  await waitForMotionReady(page);

  const maxScroll = await page.evaluate(
    () => Math.max(0, document.documentElement.scrollHeight - window.innerHeight),
  );
  const steps = [...Array.from({ length: 11 }, (_, i) => i / 10), ...Array.from({ length: 10 }, (_, i) => (9 - i) / 10)];

  for (const ratio of steps) {
    await page.evaluate((y) => window.scrollTo(0, y), Math.round(maxScroll * ratio));
    await page.waitForTimeout(120);
    const blanks = await page.locator('[data-rr-reveal]').evaluateAll((els) =>
      els
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.height > 20 && r.top >= 0 && r.bottom <= window.innerHeight * 0.85;
        })
        .map((el) => ({
          variant: el.getAttribute('data-rr-reveal'),
          opacity: Number.parseFloat(getComputedStyle(el).opacity || '1'),
        }))
        .filter((item) => item.opacity < 0.85),
    );
    expect(blanks, `blank block at ${Math.round(ratio * 100)}% scroll`).toEqual([]);
  }

  const scene = page.locator('[data-rr-scene="1"]').first();
  const seenSteps = new Set<number>();
  const sceneBounds = await scene.evaluate((el) => ({
    top: el.getBoundingClientRect().top + window.scrollY,
    height: el.getBoundingClientRect().height,
  }));
  const travel = Math.max(1, sceneBounds.height - 900);
  for (const frac of [0.1, 0.35, 0.55, 0.75, 0.95, 0.5, 0.05]) {
    await page.evaluate((y) => window.scrollTo(0, y), Math.round(sceneBounds.top + travel * frac));
    await page.waitForTimeout(120);
    const activeIdx = await scene.locator('ol > li').evaluateAll((els) =>
      els.findIndex((el) => el.getAttribute('data-active') === 'true'),
    );
    if (activeIdx >= 0) seenSteps.add(activeIdx);
  }
  expect(seenSteps.size).toBe(4);
});

test('SplitHeading keeps continuous accessible name and motion showcase passes axe AAA across 3 locales', async ({
  page,
}) => {
  test.skip(!DEV_MODE, 'Needs /dev/components motion showcase');
  const cases = [
    { path: '/dev/components', splitName: 'Every race day, mapped to the rail.' },
    { path: '/ja/dev/components', splitName: 'すべての開催日を、コース図からひらく。' },
    { path: '/vi/dev/components', splitName: 'Mọi ngày đua lớn, nhìn rõ từ trên cao.' },
  ] as const;

  for (const item of cases) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(item.path);
    await waitForMotionReady(page);

    const heading = page.getByRole('heading', { level: 3, name: item.splitName });
    await expect(heading).toBeVisible();

    const axe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
    expect(axe.violations, `axe on ${item.path}`).toEqual([]);
  }
});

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

test('scroll stays smooth under 4x CPU throttle (<= 5% frames > 33ms)', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

  await page.goto('/glossary', { waitUntil: 'networkidle' });
  await waitForMotionReady(page);
  await page.waitForTimeout(250);

  const glossaryMaxY = await page.evaluate(() => Math.max(0, document.documentElement.scrollHeight - window.innerHeight));
  const glossaryMetrics = await measureScrollFrames(page, 0, glossaryMaxY);
  expect(
    glossaryMetrics.ratio,
    `/glossary slow frames: ${glossaryMetrics.slow}/${glossaryMetrics.totalFrames}, max=${glossaryMetrics.maxDelta}ms`,
  ).toBeLessThanOrEqual(0.05);

  if (DEV_MODE) {
    await page.goto('/dev/components', { waitUntil: 'networkidle' });
    await waitForMotionReady(page);
    await page.waitForTimeout(250);

    const sceneBounds = await page.locator('[data-rr-scene="1"]').first().evaluate((el) => ({
      top: el.getBoundingClientRect().top + window.scrollY,
      height: el.getBoundingClientRect().height,
    }));
    await page.evaluate((y) => window.scrollTo(0, y), Math.round(sceneBounds.top));
    await page.waitForTimeout(250);

    const sceneMetrics = await measureScrollFrames(page, sceneBounds.top, Math.max(1, sceneBounds.height - 900));
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    expect(
      sceneMetrics.ratio,
      `CourseScrollScene slow frames: ${sceneMetrics.slow}/${sceneMetrics.totalFrames}, max=${sceneMetrics.maxDelta}ms`,
    ).toBeLessThanOrEqual(0.05);
    return;
  }

  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
});

test('reveals content after client navigation in browsers without view timelines', async ({ browser }) => {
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
  await page.goto('/glossary');
  await waitForMotionReady(page);
  await page.locator('header').getByRole('link', { name: 'Help', exact: true }).click();
  await page.waitForURL('**/help');

  const blocks = page.locator('main [data-rr-reveal]');
  expect(await blocks.count()).toBeGreaterThan(0);
  for (const block of await blocks.all()) {
    await block.scrollIntoViewIfNeeded();
    await expect(block).toHaveAttribute('data-rr-visible', '1');
    await expect(block).toHaveCSS('opacity', '1');
  }
  await ctx.close();
});
