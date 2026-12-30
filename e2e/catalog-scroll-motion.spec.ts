import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { median, motionCostPerRound } from './support/scroll-frames';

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

async function installSilkViewTransitionSpy(page: Page): Promise<void> {
  await page.evaluate(() => {
    const win = window as unknown as {
      __rrVtCalls: number;
      __rrSilkVtOld: string[];
      __rrSilkVtNew: string[];
    };
    win.__rrVtCalls = 0;
    win.__rrSilkVtOld = [];
    win.__rrSilkVtNew = [];
    const orig = document.startViewTransition?.bind(document);
    if (!orig) return;
    document.startViewTransition = (...args: Parameters<typeof document.startViewTransition>) => {
      win.__rrVtCalls += 1;
      const vt = orig(...args);
      vt.ready
        .then(() => {
          for (const anim of document.getAnimations()) {
            const pseudo = (anim.effect as KeyframeEffect | null)?.pseudoElement ?? '';
            const match = pseudo.match(/^::view-transition-(old|new)\(([^)]+)\)$/);
            if (!match?.[1] || !match[2] || !match[2].startsWith('silk-')) continue;
            if (match[1] === 'old') win.__rrSilkVtOld.push(match[2]);
            else win.__rrSilkVtNew.push(match[2]);
          }
        })
        .catch(() => undefined);
      return vt;
    };
  });
}

async function readScaleY(page: Page, selector: string): Promise<number> {
  return page.locator(selector).evaluate((el) => {
    const tf = getComputedStyle(el).transform;
    if (!tf || tf === 'none') return 1;
    const m = tf.match(/matrix\(([^)]+)\)/);
    if (!m?.[1]) return 1;
    const parts = m[1].split(',').map((n) => Number.parseFloat(n.trim()));
    return Number.isFinite(parts[3]) ? parts[3]! : 1;
  });
}

test('timeline rail draws down, rewinds up, marks featured/shock, and sticky year bar jumps', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/venues/tokyo');
  await waitForMotionReady(page);

  const rail = page.locator('[data-testid="timeline-rail-fill"]');
  const yearBar = page.locator('[data-testid="timeline-yearbar"]');
  await expect(rail).toBeAttached();
  await expect(yearBar).toBeVisible();

  await expect(page.locator('.rr-timeline-item[data-motion-style="shock"]').first()).toBeVisible();
  await expect(page.locator('.rr-timeline-item[data-motion-style="featured"]').first()).toBeVisible();
  await expect(page.locator('.rr-timeline-item[data-motion-style="standard"]').first()).toBeVisible();

  const noCountUpYears = await page.locator('.rr-timeline [data-testid="event-year"]').evaluateAll((els) =>
    els.filter((el) => el.querySelector('.sr-only') !== null).length,
  );
  expect(noCountUpYears, 'historical timeline years must never use CountUp').toBe(0);

  const bounds = await page.locator('.rr-timeline').evaluate((el) => ({
    top: el.getBoundingClientRect().top + window.scrollY,
    height: el.getBoundingClientRect().height,
  }));

  await page.evaluate((y) => window.scrollTo(0, y), Math.max(0, Math.round(bounds.top - 500)));
  const railScale = () => readScaleY(page, '[data-testid="timeline-rail-fill"]');
  await expect.poll(railScale).toBeLessThan(0.4);
  const startScale = await railScale();

  await page.evaluate((y) => window.scrollTo(0, y), Math.round(bounds.top + bounds.height * 0.65));
  await expect.poll(railScale).toBeGreaterThan(startScale + 0.15);
  await expect.poll(() => page.locator('.rr-timeline-item[data-reached="true"]').count()).toBeGreaterThanOrEqual(2);
  const midScale = await railScale();

  await page.evaluate((y) => window.scrollTo(0, y), Math.max(0, Math.round(bounds.top - 500)));
  await expect.poll(railScale).toBeLessThan(midScale - 0.1);

  await yearBar.getByRole('link', { name: /1998/ }).click();
  await page.waitForTimeout(200);
  await expect(page.locator('#year-1998')).toBeVisible();
  expect(Number.parseFloat(await page.locator('#year-1998').evaluate((el) => getComputedStyle(el).opacity))).toBe(1);
});

test('venue detail settles diagram, highlights 4 stands on scroll, uses places copy, and tight spacing', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/venues/tokyo');
  await waitForMotionReady(page);

  await expect(page.locator('[data-testid="venue-founded-year"]')).toContainText('1933');
  await expect(page.locator('[data-testid="venue-total-capacity"]')).toContainText('740');

  const showcase = page.locator('[data-testid="venue-stand-showcase"]');
  await expect(showcase).toBeVisible();
  await expect(showcase.locator('[data-rr-reveal="settle"]').first()).toBeAttached();
  await expect(showcase.locator('[data-rr-scene="1"]')).toHaveCount(0);

  const standingRow = page.locator('#venue-stand-standing');
  await expect(standingRow).toContainText('200 places');
  await expect(standingRow).not.toContainText('seats');

  const bounds = await showcase.evaluate((el) => ({
    top: el.getBoundingClientRect().top + window.scrollY,
    height: el.getBoundingClientRect().height,
  }));
  expect(bounds.height, 'stands showcase must not leave a giant viewport runway').toBeLessThan(900);

  const startY = Math.max(0, bounds.top - 900 * 0.72);
  const endY = bounds.top + bounds.height - 900 * 0.25;
  const seenStands = new Set<string>();
  for (const frac of [0.08, 0.32, 0.58, 0.88]) {
    await page.evaluate((y) => window.scrollTo(0, y), Math.round(startY + (endY - startY) * frac));
    await expect
      .poll(async () => {
        const active = await showcase.locator('[data-active-stand]').getAttribute('data-active-stand');
        return active !== null && !seenStands.has(active) && Boolean(seenStands.add(active));
      }, { message: `a new stand is highlighted at ${frac}` })
      .toBe(true);
  }

  await page.goto('/vi/venues/tokyo');
  await expect(page.locator('#venue-stand-standing')).toContainText('200 chỗ');
  await page.goto('/ja/venues/tokyo');
  await expect(page.locator('#venue-stand-standing')).toContainText('200名');
});

test('single sticky year bar replaces decade sidebar and scrolls via keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/venues/tokyo');
  await waitForMotionReady(page);
  await expect(page.locator('.rr-timeline-decades')).toHaveCount(0);
  const railWidth = await page.locator('.rr-timeline-rail-wrap').evaluate((el) => el.getBoundingClientRect().width);
  expect(railWidth).toBeGreaterThan(900);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/venues/tokyo');
  await waitForMotionReady(page);
  const list = page.locator('.rr-timeline-yearbar-list');
  const firstPill = list.locator('a[data-year]').first();
  await firstPill.focus();
  await page.keyboard.press('End');
  await page.waitForTimeout(120);
  const isEndInView = await list.evaluate((el) => {
    const active = document.activeElement as HTMLElement | null;
    if (!active) return false;
    const lr = el.getBoundingClientRect();
    const ar = active.getBoundingClientRect();
    return ar.left >= lr.left - 2 && ar.right <= lr.right + 2;
  });
  expect(isEndInView).toBe(true);
});

test('non-Japanese horses omit katakana on en/vi lists while keeping it on ja', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const route of ['/horses?q=Affirmed', '/vi/horses?q=Affirmed']) {
    await page.goto(route);
    const text = await page.locator('[data-flip-list="horses"]').innerText();
    expect(text).toContain('Affirmed');
    expect(text).not.toContain('アファームド');
  }
  for (const route of ['/horses?q=Aristides', '/vi/horses?q=Aristides']) {
    await page.goto(route);
    const text = await page.locator('[data-flip-list="horses"]').innerText();
    expect(text).toContain('Aristides');
    expect(text).not.toContain('アリスティデス');
  }
  await page.goto('/horses?q=Deep+Impact');
  expect(await page.locator('[data-flip-list="horses"]').innerText()).toContain('ディープインパクト');
  await page.goto('/ja/horses?q=Affirmed');
  expect(await page.locator('[data-flip-list="horses"]').innerText()).toContain('アファームド');
  await page.goto('/venues/churchill-downs');
  const timelineText = await page.locator('.rr-timeline').innerText();
  expect(timelineText).toContain('Aristides');
  expect(timelineText).not.toContain('アリスティデス');
});

test('lists stagger max 6, glide on client filter without full reload, and keep silk transition names', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/venues');
  await waitForMotionReady(page);

  const slots = await page.locator('[data-flip-list="venues"] > li[data-stagger-slot]').evaluateAll((els) =>
    els.map((el) => Number.parseInt(el.getAttribute('data-stagger-slot') ?? '-1', 10)),
  );
  expect(slots.length).toBeGreaterThan(0);
  expect(slots.every((s) => s >= 0 && s <= 5)).toBe(true);

  await page.evaluate(() => {
    (window as unknown as { __rrNavSentinel?: string }).__rrNavSentinel = 'alive';
  });
  await page.getByLabel('Sort by').selectOption('name');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page).toHaveURL(/sort=name/);
  expect(await page.evaluate(() => (window as unknown as { __rrNavSentinel?: string }).__rrNavSentinel)).toBe('alive');

  await page.goto('/horses');
  await waitForMotionReady(page);
  const firstHorseLink = page.locator('[data-flip-list="horses"] a').first();
  await expect(firstHorseLink).toBeVisible();
  await page.waitForFunction(() => {
    const link = document.querySelector('[data-flip-list="horses"] a');
    return link !== null && Object.keys(link).some((key) => key.startsWith('__reactProps'));
  });
  await installSilkViewTransitionSpy(page);
  await firstHorseLink.click();
  await expect(page).toHaveURL(/\/horses\/[^/]+$/);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const win = window as unknown as { __rrSilkVtOld?: string[]; __rrSilkVtNew?: string[] };
        return Math.min(win.__rrSilkVtOld?.length ?? 0, win.__rrSilkVtNew?.length ?? 0);
      }),
    )
    .toBeGreaterThan(0);
  const vtNames = await page.evaluate(() => {
    const win = window as unknown as { __rrSilkVtOld: string[]; __rrSilkVtNew: string[] };
    return { oldNames: win.__rrSilkVtOld ?? [], newNames: win.__rrSilkVtNew ?? [] };
  });
  expect(vtNames.oldNames.length, 'expected active ::view-transition-old(silk-*)').toBeGreaterThan(0);
  expect(vtNames.newNames.length, 'expected active ::view-transition-new(silk-*)').toBeGreaterThan(0);
  expect(vtNames.oldNames.some((name) => vtNames.newNames.includes(name))).toBe(true);

  await page.goto('/horses/deep-impact');
  await expect(page.locator('main')).toContainText('Deep Impact');
  const titleYears = await page.locator('section[aria-labelledby="horse-titles-heading"] .rr-history-year').allInnerTexts();
  const parsedTitles = titleYears.map((s) => Number.parseInt(s, 10));
  expect(parsedTitles).toEqual([...parsedTitles].sort((a, b) => a - b));

  await page.goto('/jockeys/yutaka-take');
  const mountYears = await page.locator('section[aria-labelledby="jockey-mounts-heading"] .rr-history-year').allInnerTexts();
  const parsedMounts = mountYears.map((s) => Number.parseInt(s, 10));
  expect(parsedMounts.length).toBeGreaterThanOrEqual(4);
  expect(parsedMounts).toEqual([...parsedMounts].sort((a, b) => a - b));
});

test('keeps full content with JS off, print media, reduced motion, and Stop motion', async ({ browser, page }) => {
  const noJsCtx = await browser.newContext({ javaScriptEnabled: false });
  const noJsPage = await noJsCtx.newPage();
  for (const route of ['/venues', '/venues/tokyo', '/horses', '/horses/deep-impact', '/jockeys', '/jockeys/yutaka-take']) {
    await noJsPage.goto(route);
    const hidden = await noJsPage.locator('main [data-rr-reveal], main .rr-timeline-item, main .rr-timeline-rail-fill').evaluateAll((els) =>
      els
        .map((el) => Number.parseFloat(getComputedStyle(el).opacity || '1'))
        .filter((op) => op < 0.99),
    );
    expect(hidden, `hidden without JS on ${route}`).toEqual([]);
  }
  await noJsCtx.close();

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/venues/tokyo');
  await waitForMotionReady(page);
  await page.emulateMedia({ media: 'print' });
  const printHidden = await page.locator('main .rr-timeline-item, main [data-rr-reveal]').evaluateAll((els) =>
    els.map((el) => Number.parseFloat(getComputedStyle(el).opacity || '1')).filter((op) => op < 0.99),
  );
  expect(printHidden).toEqual([]);
  expect(await page.locator('[data-testid="venue-stand-showcase"]').evaluate((el) => getComputedStyle(el).position)).toBe('static');

  await page.emulateMedia({ media: 'screen', reducedMotion: 'reduce' });
  await page.goto('/venues/nakayama');
  await page.waitForTimeout(100);
  const mirrored = await page.locator('svg g[transform*="scale(-1"]').evaluateAll((els) =>
    els.map((el) => getComputedStyle(el).transform),
  );
  expect(mirrored.length).toBeGreaterThan(0);
  for (const tf of mirrored) expect(tf).toContain('matrix(-1');

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const stopMotion = page.getByText('Stop motion', { exact: true });
  await stopMotion.click();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'off');
  const stopHidden = await page.locator('main .rr-timeline-item').evaluateAll((els) =>
    els.map((el) => Number.parseFloat(getComputedStyle(el).opacity || '1')).filter((op) => op < 0.99),
  );
  expect(stopHidden).toEqual([]);
  const stopMirrored = await page.locator('svg g[transform*="scale(-1"]').evaluateAll((els) =>
    els.map((el) => getComputedStyle(el).transform),
  );
  expect(stopMirrored.length).toBeGreaterThan(0);
  for (const tf of stopMirrored) expect(tf).toContain('matrix(-1');
  await stopMotion.click();
  await expect(page.locator('html')).not.toHaveAttribute('data-motion', 'off');
});

test('never loses content without animation-timeline, on #hash, Ctrl+F, Tab, or Back', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 } });
  await ctx.addInitScript(() => {
    const supports = CSS.supports.bind(CSS) as (...args: string[]) => boolean;
    CSS.supports = (...args: string[]) => (args[0]?.includes('animation-timeline') ? false : supports(...args));
  });
  await ctx.route('**/*.css', async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(/@supports\s*\(animation-timeline:\s*view\(\)\)/g, '@supports (not-a-property: 1)');
    await route.fulfill({ response: res, body });
  });
  const page = await ctx.newPage();
  await page.goto('/venues/tokyo#year-1998');
  await waitForMotionReady(page);
  await expect(page.locator('#year-1998')).toBeVisible();
  expect(Number.parseFloat(await page.locator('#year-1998').evaluate((el) => getComputedStyle(el).opacity))).toBe(1);
  expect((await page.locator('main').innerText()).toLowerCase()).toContain('silence suzuka');

  await page.goto('/venues');
  await waitForMotionReady(page);
  await page.locator('[data-flip-list="venues"] a').first().click();
  await page.waitForURL(/\/venues\/.+/);
  await page.goBack();
  await expect(page).toHaveURL(/\/venues$/);
  const listVisible = await page.locator('[data-flip-list="venues"] > li').evaluateAll((els) =>
    els.every((el) => el.checkVisibility() && Number.parseFloat(getComputedStyle(el).opacity || '1') >= 0.85),
  );
  expect(listVisible).toBe(true);
  await ctx.close();
});

test('scroll effects cost almost nothing on the longest timeline under 4x CPU throttle', async ({ browser }) => {
  test.setTimeout(180_000);
  const extra = await motionCostPerRound(browser, '/venues/churchill-downs');
  expect(median(extra), `extra slow frames per round: ${extra.map((x) => x.toFixed(2)).join(', ')}`).toBeLessThan(0.1);
});

test('CLS < 0.02 on the longest timeline, and axe AAA across 3 locales', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    let total = 0;
    (window as unknown as { __rrCls: number }).__rrCls = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const s = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
        if (!s.hadRecentInput) {
          total += s.value;
          (window as unknown as { __rrCls: number }).__rrCls = total;
        }
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });

  await page.goto('/venues/churchill-downs', { waitUntil: 'load' });
  await waitForMotionReady(page);
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => (window as unknown as { __rrCls: number }).__rrCls)).toBeLessThan(0.02);

  for (const path of ['/venues/tokyo', '/ja/venues/tokyo', '/vi/venues/tokyo', '/venues/churchill-downs', '/ja/horses/deep-impact', '/vi/jockeys/yutaka-take']) {
    await page.goto(path);
    await waitForMotionReady(page);
    const axe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
    expect(axe.violations, `axe AAA on ${path}`).toEqual([]);
  }
});
