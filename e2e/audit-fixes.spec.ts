import { expect, test, type Page } from '@playwright/test';

async function waitForMotionReady(page: Page): Promise<void> {
  await page.waitForFunction(() => document.documentElement.dataset.motionReady === '1');
}

async function waitForDisplayPrefsHydration(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const input = document.querySelector('input[name="rr-stop-motion"]');
    return input !== null && Object.keys(input).some((key) => key.startsWith('__reactProps'));
  });
}

test('printing a race day keeps the track lighting on the drawing and nothing sticky', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/race-days/churchill-downs-2027-05-01');
  await waitForMotionReady(page);
  await page.emulateMedia({ media: 'print' });

  const drawing = page.locator('.rr-stand-tilt');
  const overlay = page.locator('.rr-track-overlay');
  await expect(drawing).toBeVisible();
  await expect(overlay).toBeVisible();

  const drawingBox = (await drawing.boundingBox())!;
  const overlayBox = (await overlay.boundingBox())!;
  expect(overlayBox.x).toBeGreaterThanOrEqual(drawingBox.x - 2);
  expect(overlayBox.y).toBeGreaterThanOrEqual(drawingBox.y - 2);
  expect(overlayBox.x + overlayBox.width).toBeLessThanOrEqual(drawingBox.x + drawingBox.width + 2);
  expect(overlayBox.y + overlayBox.height).toBeLessThanOrEqual(drawingBox.y + drawingBox.height + 2);

  const sticky = await page.locator('main *').evaluateAll((elements) =>
    elements.filter((el) => getComputedStyle(el).position === 'sticky').map((el) => el.className),
  );
  expect(sticky).toEqual([]);
});

test('H7: season map hit circles do not overlap, list links meet 44px, and accessibility copy is honest', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/season');
  await waitForMotionReady(page);

  const mapSvgs = page.locator('section[aria-labelledby="season-map-heading"] svg[role="group"]');
  const mapCount = await mapSvgs.count();
  expect(mapCount).toBe(2);

  for (let m = 0; m < mapCount; m += 1) {
    const circles = await mapSvgs
      .nth(m)
      .locator('.rr-map-hit')
      .evaluateAll((els) =>
        els.map((el) => ({
          cx: Number.parseFloat(el.getAttribute('cx') ?? 'NaN'),
          cy: Number.parseFloat(el.getAttribute('cy') ?? 'NaN'),
          r: Number.parseFloat(el.getAttribute('r') ?? 'NaN'),
        })),
      );
    expect(circles.length, `expected .rr-map-hit circles in map ${m}`).toBeGreaterThan(0);
    for (let i = 0; i < circles.length; i += 1) {
      for (let j = i + 1; j < circles.length; j += 1) {
        const a = circles[i]!;
        const b = circles[j]!;
        const dist = Math.hypot(a.cx - b.cx, a.cy - b.cy);
        expect(dist, `map ${m} markers ${i} and ${j} overlap`).toBeGreaterThanOrEqual(a.r + b.r - 0.5);
      }
    }
  }

  const venueDetails = page.locator('.rr-venue-list-details');
  const isOpen = await venueDetails.evaluate((el) => el.hasAttribute('open'));
  if (!isOpen) await venueDetails.locator('summary').click();
  const venueLinks = venueDetails.locator('a');
  const linkCount = await venueLinks.count();
  expect(linkCount).toBeGreaterThan(0);
  for (let i = 0; i < linkCount; i += 1) {
    const box = await venueLinks.nth(i).boundingBox();
    expect(box, `venue list link ${i} box`).not.toBeNull();
    expect(box!.height, `venue list link ${i} height`).toBeGreaterThanOrEqual(44);
  }

  const claims: Array<[string, RegExp]> = [
    ['/accessibility', /every interactive button or link is at least 44\s*(?:by|×|x)\s*44/i],
    ['/ja/accessibility', /すべてのボタンやリンクは\s*44\s*[×x]\s*44/],
    ['/vi/accessibility', /mọi nút và liên kết đều.*44\s*[×x]\s*44/i],
  ];
  for (const [route, pattern] of claims) {
    await page.goto(route);
    const bodyText = await page.locator('main').innerText();
    expect(bodyText, `stale 44x44 claim on ${route}`).not.toMatch(pattern);
  }
});

test('H8: DisplayPrefs keeps synchronous rapid clicks, concurrent 2-tab edits, and syncs across tabs', async ({ browser }) => {
  const context = await browser.newContext();
  const tab1 = await context.newPage();
  const tab2 = await context.newPage();

  await tab1.goto('/');
  await tab2.goto('/glossary');
  await waitForDisplayPrefsHydration(tab1);
  await waitForDisplayPrefsHydration(tab2);

  await tab1.evaluate(() => {
    const labels = [...document.querySelectorAll('footer label')];
    for (const target of ['Stop motion', 'High contrast', 'Largest']) {
      const label = labels.find((el) => el.textContent?.trim() === target) as HTMLElement | undefined;
      if (!label) throw new Error(`Missing DisplayPrefs label: ${target}`);
      label.click();
    }
  });

  await expect(tab1.locator('html')).toHaveAttribute('data-motion', 'off');
  await expect(tab1.locator('html')).toHaveAttribute('data-contrast', 'high');
  await expect(tab1.locator('html')).toHaveAttribute('data-size', 'largest');
  await expect(tab2.locator('html')).toHaveAttribute('data-motion', 'off');
  await expect(tab2.locator('html')).toHaveAttribute('data-contrast', 'high');
  await expect(tab2.locator('html')).toHaveAttribute('data-size', 'largest');
  await context.close();

  // C10: concurrent different-field edits across two tabs both survive
  const concurrentCtx = await browser.newContext();
  const a = await concurrentCtx.newPage();
  const b = await concurrentCtx.newPage();
  await a.goto('/');
  await b.goto('/glossary');
  await waitForDisplayPrefsHydration(a);
  await waitForDisplayPrefsHydration(b);
  await Promise.all([
    a.evaluate(() => {
      const el = [...document.querySelectorAll('footer label')].find((l) => l.textContent?.trim() === 'Large') as HTMLElement | undefined;
      el?.click();
    }),
    b.evaluate(() => {
      const el = [...document.querySelectorAll('footer label')].find((l) => l.textContent?.trim() === 'High contrast') as HTMLElement | undefined;
      el?.click();
    }),
  ]);
  await expect(a.locator('html')).toHaveAttribute('data-size', 'large');
  await expect(a.locator('html')).toHaveAttribute('data-contrast', 'high');
  await expect(b.locator('html')).toHaveAttribute('data-size', 'large');
  await expect(b.locator('html')).toHaveAttribute('data-contrast', 'high');
  // Post-merge reload must keep both edits persisted in the cookie (Round 1 P2 #1)
  await a.reload();
  await expect(a.locator('html')).toHaveAttribute('data-size', 'large');
  await expect(a.locator('html')).toHaveAttribute('data-contrast', 'high');
  await concurrentCtx.close();
});

test('M10: unknown and dynamic entity 404s return localized SSR 404 even with JS off (P1-2 / C22)', async ({ request, browser }) => {
  const cases = [
    { path: '/does-not-exist', lang: 'en', seasonHref: '/season', titlePart: 'Page not found' },
    { path: '/ja/does-not-exist', lang: 'ja', seasonHref: '/ja/season', titlePart: 'ページが見つかりません' },
    { path: '/vi/does-not-exist', lang: 'vi', seasonHref: '/vi/season', titlePart: 'Không tìm thấy trang' },
    { path: '/vi/a/b/c', lang: 'vi', seasonHref: '/vi/season', titlePart: 'Không tìm thấy trang' },
    { path: '/venues/nonexistent', lang: 'en', seasonHref: '/season', titlePart: 'Page not found' },
    { path: '/vi/venues/nonexistent', lang: 'vi', seasonHref: '/vi/season', titlePart: 'Không tìm thấy trang' },
    { path: '/ja/race-days/nonexistent', lang: 'ja', seasonHref: '/ja/season', titlePart: 'ページが見つかりません' },
    { path: '/vi/horses/nonexistent', lang: 'vi', seasonHref: '/vi/season', titlePart: 'Không tìm thấy trang' },
    { path: '/ja/jockeys/nonexistent', lang: 'ja', seasonHref: '/ja/season', titlePart: 'ページが見つかりません' },
  ] as const;

  for (const item of cases) {
    const res = await request.get(item.path);
    expect(res.status(), item.path).toBe(404);
    const html = await res.text();
    expect(html, `unexpected __next_error__ on ${item.path}`).not.toContain('__next_error__');
    expect(html, `lang on ${item.path}`).toMatch(new RegExp(`<html[^>]*\\blang="${item.lang}"`));
    expect(html, `title on ${item.path}`).toContain(item.titlePart);
    expect(html, `noindex on ${item.path}`).toMatch(/name="robots"[^>]*noindex/);
    expect(html, `canonical leaked on ${item.path}`).not.toMatch(/rel="canonical"/);
    expect(html, `hreflang leaked on ${item.path}`).not.toMatch(/rel="alternate"[^>]*hrefLang=/i);
    expect(html, `header on ${item.path}`).toContain('<header');
    expect(html, `main on ${item.path}`).toContain('<main');
    expect(html, `h1 on ${item.path}`).toContain('<h1');
    expect(html, `season link on ${item.path}`).toMatch(new RegExp(`href="${item.seasonHref}(?:[?#"]|$)`));
  }

  const badEnc = await request.get('/ja/%E0%A4%A');
  expect(badEnc.status()).toBe(400);

  const noJsCtx = await browser.newContext({ javaScriptEnabled: false });
  const noJsPage = await noJsCtx.newPage();
  const res = await noJsPage.goto('/vi/venues/nonexistent');
  expect(res?.status()).toBe(404);
  await expect(noJsPage.locator('html')).toHaveAttribute('lang', 'vi');
  await expect(noJsPage.locator('h1')).toContainText('Không tìm thấy trang');
  await noJsCtx.close();
});

test('M13: no-JS /season has one language trigger, unique IDs, and keeps query on locale switch', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/season?country=JP&month=5');

  await expect(page.locator('.rr-lang-trigger')).toHaveCount(1);

  const duplicateIds = await page.evaluate(() => {
    const seen = new Set<string>();
    const dupes: string[] = [];
    for (const el of document.querySelectorAll('[id]')) {
      const id = el.id;
      if (!id) continue;
      if (seen.has(id)) dupes.push(id);
      else seen.add(id);
    }
    return dupes;
  });
  expect(duplicateIds).toEqual([]);

  await page.locator('.rr-lang-trigger').click();
  await page.getByRole('link', { name: '日本語' }).click();
  await expect(page).toHaveURL(/\/ja\/season\?country=JP&month=5$/);
  await context.close();
});

test('M14: #year-1990 updates readout, modes are independent, and End key clears hold (C12 / C13)', async ({ browser }) => {
  const modes = [
    { name: 'normal', motionOff: false, reducedMotion: 'no-preference' as const },
    { name: 'reduced-motion', motionOff: false, reducedMotion: 'reduce' as const },
    { name: 'stop-motion', motionOff: true, reducedMotion: 'no-preference' as const },
  ];

  for (const mode of modes) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: mode.reducedMotion,
    });
    const page = await context.newPage();
    await page.goto('/venues/tokyo');
    if (mode.reducedMotion === 'no-preference') await waitForMotionReady(page);
    else await waitForDisplayPrefsHydration(page);
    if (mode.motionOff) {
      await waitForDisplayPrefsHydration(page);
      await page.getByText('Stop motion', { exact: true }).click();
      await expect(page.locator('html')).toHaveAttribute('data-motion', 'off');
    }

    const yearBar = page.locator('[data-testid="timeline-yearbar"]');
    await yearBar.locator('a[href="#year-1990"]').click();
    await expect(page.locator('[data-testid="timeline-active-year"]')).toHaveText('1990');
    const activeYears = await yearBar
      .locator('.rr-timeline-year-pill[data-active="true"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-year')));
    expect(activeYears, `active pills in ${mode.name}`).toEqual(['1990']);

    if (mode.name === 'normal') {
      await yearBar.locator('a[data-year]').first().click();
      // Leave the year bar first: there, End moves between years instead of scrolling the page.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const lastYear = await yearBar.locator('a[data-year]').last().getAttribute('data-year');
      await page.keyboard.press('End');
      // Shorter than the 900 ms a clicked year stays put, so End itself must let go of it.
      await expect(page.locator('[data-testid="timeline-active-year"]')).toHaveText(lastYear!, { timeout: 700 });
    }
    await context.close();
  }
});

test('C20: LocaleSwitch keeps Enter-submitted query when window.navigation is absent', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(() => {
    Object.defineProperty(window, 'navigation', { configurable: true, value: undefined });
  });
  const page = await context.newPage();
  await page.goto('/season?season=2027', { waitUntil: 'networkidle' });
  const q = page.locator('form[role="search"] input[name="q"]');
  await q.fill('Derby');
  await q.press('Enter');
  await expect(page).toHaveURL(/q=Derby/);
  await expect(page.locator('.rr-lang-popover a[hreflang="ja"]')).toHaveAttribute('href', /\/ja\/season\?.*q=Derby/);

  await page.goto('/venues', { waitUntil: 'networkidle' });
  const vq = page.locator('form[role="search"] input[name="q"]');
  await vq.fill('Tokyo');
  await vq.press('Enter');
  await expect(page).toHaveURL(/q=Tokyo/);
  await expect(page.locator('.rr-lang-popover a[hreflang="ja"]')).toHaveAttribute('href', /\/ja\/venues\?.*q=Tokyo/);
  await context.close();
});

test('L8: 320x256 with largest font keeps site header static without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 256 });
  await page.goto('/');
  await waitForDisplayPrefsHydration(page);
  await page.getByText('Largest', { exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-size', 'largest');

  const headerPosition = await page
    .locator('.rr-site-header')
    .evaluate((el) => getComputedStyle(el).position);
  expect(headerPosition).toBe('static');

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('L10: reduced motion pauses home race promptly with Watch the race button', async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.goto('/');

  const stage = page.locator('[data-testid="race-stage"]');
  await expect(stage).toHaveAttribute('data-paused', 'true', { timeout: 5_000 });
  await expect(page.getByRole('button', { name: 'Watch the race' })).toBeVisible({ timeout: 5_000 });
  await context.close();
});
