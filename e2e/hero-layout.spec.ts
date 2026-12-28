import { expect, test, type Page } from '@playwright/test';

const LOCALES = ['/', '/ja', '/vi'] as const;
const SIZES = ['normal', 'large', 'largest'] as const;
const WIDTHS = [900, 960, 1024, 1100, 1200, 1280, 1440] as const;

const SIZE_PCT: Record<(typeof SIZES)[number], number> = {
  normal: 112.5,
  large: 131.25,
  largest: 150,
};

async function measureHeroGeometry(page: Page, size: (typeof SIZES)[number], zoom: 1 | 2) {
  await page.evaluate(
    ({ sizeKey, pct, scale }) => {
      if (sizeKey === 'normal') delete document.documentElement.dataset.size;
      else document.documentElement.dataset.size = sizeKey;
      document.documentElement.style.fontSize = `${pct * scale}%`;
    },
    { sizeKey: size, pct: SIZE_PCT[size], scale: zoom },
  );
  await page.waitForTimeout(20);

  return page.evaluate(() => {
    const svg = document.querySelector('[data-testid="race-track-lens"] svg');
    const siteH1 = document.querySelector('#home-site-heading');
    const infield = document.querySelector('[data-testid="stage-infield"]');
    const heading = document.querySelector('#hero-race-heading');
    const cta = document.querySelector('[data-testid="race-stage"] a[href*="/race-days/"]');
    const status = document.querySelector('[data-testid="winner-banner"], [data-testid="race-status-line"]');
    const stands = document.querySelector('[aria-labelledby="home-stands-heading"]');
    if (!svg || !siteH1 || !infield || !heading || !cta || !status) return null;

    const sr = svg.getBoundingClientRect();
    const scaleY = sr.height / 488;
    const scaleX = sr.width / 1016;
    const innerTop = sr.top + (133 - 24) * scaleY;
    const innerBottom = sr.top + (413 - 24) * scaleY;
    const innerLeft = sr.left + (190 - 92) * scaleX;
    const innerRight = sr.left + (1010 - 92) * scaleX;

    const boxes = [heading, cta, status].map((el) => el.getBoundingClientRect());
    const minTop = Math.min(...boxes.map((r) => r.top));
    const maxBottom = Math.max(...boxes.map((r) => r.bottom));
    const minLeft = Math.min(...boxes.map((r) => r.left));
    const maxRight = Math.max(...boxes.map((r) => r.right));
    const h1Rect = siteH1.getBoundingClientRect();
    const standsRect = stands?.getBoundingClientRect() ?? null;

    const strictlyInside =
      minTop >= innerTop - 1 &&
      maxBottom <= innerBottom + 1 &&
      minLeft >= innerLeft - 1 &&
      maxRight <= innerRight + 1;
    const strictlyAbove = maxBottom <= sr.top + 1;
    const strictlyBelow = minTop >= sr.bottom - 1;

    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      strictlyInside,
      strictlyAbove,
      strictlyBelow,
      overlapsSiteH1: minTop < h1Rect.bottom - 1,
      overlapsStands: standsRect ? maxBottom > standsRect.top + 1 : false,
      svgTop: Math.round(sr.top),
      svgBottom: Math.round(sr.bottom),
      innerTop: Math.round(innerTop),
      innerBottom: Math.round(innerBottom),
      minTop: Math.round(minTop),
      maxBottom: Math.round(maxBottom),
    };
  });
}

async function checkHeroMatrix(page: Page, zoom: 1 | 2): Promise<string[]> {
  const failures: string[] = [];
  for (const path of LOCALES) {
    await page.goto(path);
    for (const size of SIZES) {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        const geo = await measureHeroGeometry(page, size, zoom);
        const label = `${path} ${size} zoom=${zoom} @${width}px`;
        if (!geo) {
          failures.push(`${label}: missing hero elements`);
          continue;
        }
        if (geo.overflow > 0) failures.push(`${label}: overflow ${geo.overflow}px`);
        if (!geo.strictlyInside && !geo.strictlyAbove && !geo.strictlyBelow) {
          failures.push(`${label}: overlaps track rail (${JSON.stringify(geo)})`);
        }
        if (geo.overlapsSiteH1) {
          failures.push(`${label}: overlaps site h1`);
        }
        if (geo.overlapsStands) {
          failures.push(`${label}: overlaps stands grid`);
        }
      }
    }
  }
  return failures;
}

test('hero copy sits cleanly inside rail or outside track across 900-1440px (100% font)', async ({ page }) => {
  test.setTimeout(60_000);
  const failures = await checkHeroMatrix(page, 1);
  expect(failures).toEqual([]);
});

test('hero copy sits cleanly inside rail or outside track across 900-1440px (200% browser font)', async ({ page }) => {
  test.setTimeout(60_000);
  const failures = await checkHeroMatrix(page, 2);
  expect(failures).toEqual([]);
});

test('hero keeps mobile stacked layout and CTA flush alignment at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const metrics = await page.evaluate(() => {
    const svg = document.querySelector('[data-testid="race-track-lens"] svg')!.getBoundingClientRect();
    const infield = document.querySelector('[data-testid="stage-infield"]')!.getBoundingClientRect();
    const menu = document.querySelector('header summary')!.getBoundingClientRect();
    const cta = document.querySelector('[data-testid="race-stage"] a[href*="/race-days/"]')!.getBoundingClientRect();
    return {
      copyAboveSvg: infield.bottom <= svg.top + 1,
      rightDiff: Math.abs(menu.right - cta.right),
    };
  });
  expect(metrics.copyAboveSvg).toBe(true);
  expect(metrics.rightDiff).toBeLessThanOrEqual(1);
});
