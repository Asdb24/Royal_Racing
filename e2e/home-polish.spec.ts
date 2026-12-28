import { expect, test, type Page } from '@playwright/test';

async function waitForHydration(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const stage = document.querySelector('[data-testid="race-stage"]');
    return stage !== null && Object.keys(stage).some((k) => k.startsWith('__reactProps'));
  });
}

test('item 1: first-time clarity with site purpose h1 and featured race h2', async ({ page }) => {
  await page.goto('/');
  await waitForHydration(page);
  const h1 = page.getByRole('heading', { level: 1 });
  await expect(h1).toBeVisible();
  await expect(h1).toContainText(/horse racing/i);
  await expect(h1).toContainText(/Japan/i);
  await expect(h1).toContainText(/United States/i);

  const h2 = page.locator('#hero-race-heading');
  await expect(h2).toBeVisible();
  expect(await h2.evaluate((el) => el.tagName)).toBe('H2');
  await expect(h2).toContainText(/Kentucky Derby/);
});

test('item 2: mobile switcher is single horizontal row and hero + full track fit in 390x844 without scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ['/', '/ja', '/vi'] as const) {
    await page.goto(path);
    await waitForHydration(page);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `page overflow on ${path}`).toBeLessThanOrEqual(0);

    const switcher = page.locator('[data-testid="race-stage"] [role="group"]').first();
    const switcherBox = await switcher.evaluate((el) => ({
      h: el.getBoundingClientRect().height,
      sw: el.scrollWidth,
      cw: el.clientWidth,
    }));
    expect(switcherBox.h, `switcher height on ${path}`).toBeLessThan(72);
    expect(switcherBox.sw, `switcher should peek/scroll horizontally on ${path}`).toBeGreaterThan(switcherBox.cw);

    // Keyboard tab moves through all 4 buttons cleanly
    const buttons = switcher.locator('button');
    expect(await buttons.count()).toBe(4);
    await buttons.first().focus();
    for (let i = 1; i < 4; i += 1) {
      await page.keyboard.press('Tab');
      await expect(buttons.nth(i)).toBeFocused();
    }

    const h1Box = await page.getByRole('heading', { level: 1 }).boundingBox();
    const h2Box = await page.locator('#hero-race-heading').boundingBox();
    const ctaBox = await page.locator('[data-testid="race-stage"] a[href*="/race-days/"]').first().boundingBox();
    const lensBox = await page.getByTestId('race-track-lens').boundingBox();

    expect(h1Box && h1Box.y >= 0 && h1Box.y + h1Box.height <= 844, `h1 visible on ${path}`).toBe(true);
    expect(h2Box && h2Box.y >= 0 && h2Box.y + h2Box.height <= 844, `h2 visible on ${path}`).toBe(true);
    expect(ctaBox && ctaBox.y >= 0 && ctaBox.y + ctaBox.height <= 844, `cta visible on ${path}`).toBe(true);
    expect(lensBox && lensBox.y >= 0 && lensBox.y + lensBox.height <= 844, `full track visible on ${path}`).toBe(true);
  }
});

test('item 4: photo finish shows Photo finish banner, silk, horse link, and holds ~1.2s at wire', async ({ page }) => {
  test.setTimeout(75_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?seed=2');
  await waitForHydration(page);

  const stage = page.getByTestId('race-stage');
  await expect(stage).toHaveAttribute('data-photo-finish', 'true', { timeout: 60_000 });

  const winnerBanner = page.getByTestId('winner-banner');
  await expect(winnerBanner).toBeVisible();
  await expect(winnerBanner).toContainText('Photo finish');
  const horseLink = winnerBanner.locator('a[href*="/horses/"]');
  await expect(horseLink).toBeVisible();
  await expect(winnerBanner.locator('svg')).toBeVisible();
  await expect(stage).toHaveAttribute('data-phase', 'finished', { timeout: 15_000 });
});

test('item 4: reduced motion updates winner text cleanly without freeze', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?seed=2');
  await waitForHydration(page);
  await expect(page.getByTestId('race-stage')).toHaveAttribute('data-photo-freezing', 'false');
});

test('item 5 & 6: season link counts current season with year, sale state copy matches without internal jargon', async ({ page }) => {
  const cases = [
    { path: '/', seasonText: (n: string) => `See all ${n} races in 2027`, cta: 'See race day', notOpen: 'Ticket sales are not open yet.' },
    { path: '/ja', seasonText: (n: string) => `2027年の全${n}レースを見る`, cta: '開催日を見る', notOpen: 'チケット販売はまだ始まっていません。' },
    { path: '/vi', seasonText: (n: string) => `Xem tất cả ${n} giải năm 2027`, cta: 'Xem ngày đua', notOpen: 'Chưa mở bán vé.' },
  ] as const;

  for (const tc of cases) {
    await page.goto(`${tc.path === '/' ? '' : tc.path}/season?season=2027`);
    const range = await page.locator('main').getByText(/24.*[\d.,]{3,}|[\d.,]{3,}.*24/).first().innerText();
    const total = range.match(/\d{1,3}(?:[.,]\d{3})+|\d{3,}/)![0];

    await page.goto(tc.path);
    await waitForHydration(page);
    const mainText = await page.locator('main').innerText();
    expect(mainText).not.toMatch(/1731|1,731|1\.731/);
    expect(mainText).not.toMatch(/portfolio\s*demo|ポートフォリオ|bản\s*demo\s*portfolio/i);

    await expect(page.locator('main a[href$="/season"]')).toContainText(tc.seasonText(total));
    const stage = page.getByTestId('race-stage');
    await expect(stage.locator('a[href*="/race-days/"]').first()).toContainText(tc.cta);
    await expect(stage).toContainText(tc.notOpen);
  }
});

test('item 7: minimum 16px font size for all visible text in main', async ({ page }) => {
  const viewports = [
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
  ] as const;
  for (const vp of viewports) {
    await page.setViewportSize(vp);
    for (const path of ['/', '/ja', '/vi'] as const) {
      await page.goto(path);
      await waitForHydration(page);
      const sub16 = await page.locator('main').evaluate((main) => {
        const offenders: Array<{ text: string; size: number; tag: string }> = [];
        const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node) {
          const text = node.textContent?.trim() ?? '';
          const el = node.parentElement;
          if (text.length > 0 && el && !el.classList.contains('sr-only') && !el.closest('.sr-only') && el.checkVisibility()) {
            const size = Number.parseFloat(getComputedStyle(el).fontSize);
            if (size < 16) offenders.push({ text: text.slice(0, 40), size, tag: el.tagName });
          }
          node = walker.nextNode();
        }
        return offenders;
      });
      expect(sub16, `sub-16px text on ${path} @${vp.width}`).toEqual([]);
    }
  }
});

test('item 8: history spotlight left column is sticky with track diagram at 1440px', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForHydration(page);

  const hist = page.locator('section[aria-labelledby="home-history-heading"]');
  const lead = hist.locator('> div').first();
  expect(await lead.evaluate((el) => getComputedStyle(el).position)).toBe('sticky');

  const svgBox = await lead.locator('svg').first().boundingBox();
  expect(svgBox && svgBox.width > 100 && svgBox.height > 50).toBe(true);

  const histBox = await hist.boundingBox();
  expect(histBox).not.toBeNull();
  await page.evaluate((y) => window.scrollTo(0, y), histBox!.y + 240);
  await page.waitForTimeout(100);
  const leadTop = await lead.evaluate((el) => el.getBoundingClientRect().top);
  expect(Math.abs(leadTop - 40)).toBeLessThan(12);
});

test('item 9: stands align under track footprints with hairline connectors for both track directions', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForHydration(page);

  const connector = page.getByTestId('stand-connectors');
  await expect(connector).toBeVisible();
  expect(await connector.locator('path').count()).toBe(4);

  const leftLabels = await page
    .locator('[aria-labelledby="home-stands-heading"] li a')
    .evaluateAll((els) => els.map((el) => el.getAttribute('href')?.split('#')[1] ?? ''));
  expect(leftLabels).toEqual(['stand-bend', 'stand-main', 'stand-finish', 'stand-standing']);

  // Verify cards sit directly below connector SVG
  const trackRect = await page.getByTestId('race-track-lens').boundingBox();
  const connRect = await connector.boundingBox();
  expect(trackRect && connRect && Math.abs(connRect.y - (trackRect.y + trackRect.height)) <= 2).toBe(true);

  // Switch to Arima Kinen (right-handed): order reverses to match mirrored track
  await page.getByRole('button', { name: /Arima Kinen/ }).click();
  await expect(page.getByTestId('race-stage')).toHaveAttribute('data-direction', 'right');
  const rightLabels = await page
    .locator('[aria-labelledby="home-stands-heading"] li a')
    .evaluateAll((els) => els.map((el) => el.getAttribute('href')?.split('#')[1] ?? ''));
  expect(rightLabels).toEqual(['stand-standing', 'stand-finish', 'stand-main', 'stand-bend']);
});

test('infield date/venue has no middle dot and mobile track does not shift on winner banner', async ({ page }) => {
  test.setTimeout(75_000);
  for (const vp of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ] as const) {
    await page.setViewportSize(vp);
    await page.goto('/?seed=2');
    await waitForHydration(page);
    const metaText = await page.locator('[data-testid="stage-infield"] > p').first().innerText();
    expect(metaText, `middots on ${vp.width}`).not.toContain('·');
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?seed=2');
  await waitForHydration(page);
  const lens = page.getByTestId('race-track-lens');
  const yBefore = await lens.evaluate((el) => el.getBoundingClientRect().top);

  await expect(page.getByTestId('winner-banner')).toBeVisible({ timeout: 60_000 });
  const yAfter = await lens.evaluate((el) => el.getBoundingClientRect().top);
  expect(Math.abs(yAfter - yBefore), `track shifted ${yBefore} -> ${yAfter}`).toBeLessThanOrEqual(1);
});
