import { expect, test } from '@playwright/test';

async function installViewTransitionSpy(page: import('@playwright/test').Page): Promise<void> {
  await page.evaluate(() => {
    const win = window as unknown as {
      __rrVtCalls: number;
      __rrVtAnims: string[];
    };
    win.__rrVtCalls = 0;
    win.__rrVtAnims = [];
    const orig = document.startViewTransition?.bind(document);
    if (!orig) return;
    document.startViewTransition = (...args: Parameters<typeof document.startViewTransition>) => {
      win.__rrVtCalls += 1;
      const vt = orig(...args);
      vt.ready
        .then(() => {
          for (const anim of document.getAnimations()) {
            const name = (anim as CSSAnimation).animationName;
            if (name) win.__rrVtAnims.push(name);
          }
        })
        .catch((err: unknown) => {
          win.__rrVtAnims.push(`ERROR:${String(err)}`);
        });
      return vt;
    };
  });
}

/** A click before hydration is a plain page load, which has no view transition to observe. */
async function waitForHydration(page: import('@playwright/test').Page): Promise<void> {
  await page.waitForFunction(() => {
    const btn = document.querySelector('header button.rr-lang-trigger');
    return btn !== null && Object.keys(btn).some((key) => key.startsWith('__reactProps'));
  });
}

test('locale switch invokes document.startViewTransition with crossfade and preserves scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/glossary');
  await waitForHydration(page);

  await installViewTransitionSpy(page);
  const maxScroll = await page.evaluate(
    () => Math.max(0, document.documentElement.scrollHeight - window.innerHeight),
  );
  expect(maxScroll).toBeGreaterThan(200);
  const startY = Math.round(maxScroll * 0.5);
  await page.evaluate((y) => window.scrollTo(0, y), startY);
  // Nudge up briefly and wait until the smart sticky header finishes sliding into view
  await page.waitForTimeout(80);
  await page.evaluate((y) => window.scrollTo(0, y - 16), startY);
  await page.waitForFunction(() => {
    const h = document.querySelector('header.rr-site-header');
    return h !== null && h.getAttribute('data-hidden') === 'false' && h.getBoundingClientRect().top >= -0.01;
  });

  const switches = [
    { trigger: 'Language: English, EN', label: '日本語', url: '/ja/glossary', lang: 'ja' },
    { trigger: '表示言語：日本語', label: 'Tiếng Việt', url: '/vi/glossary', lang: 'vi' },
    { trigger: 'Ngôn ngữ: Tiếng Việt, VI', label: 'English', url: '/glossary', lang: 'en' },
  ] as const;

  let previousCalls = 0;
  for (const step of switches) {
    // A running view transition covers the page and takes the click.
    await page.waitForFunction(() => !document.getAnimations().some((animation) => animation.playState === 'running' &&
      (animation.effect as KeyframeEffect | null)?.pseudoElement?.startsWith('::view-transition')));
    await page.evaluate(() => window.scrollBy(0, -24));
    await page.waitForFunction(() => {
      const h = document.querySelector('header.rr-site-header');
      return h !== null && h.getAttribute('data-hidden') === 'false' && h.getBoundingClientRect().top >= -0.01;
    });
    const trigger = page.getByRole('banner').getByRole('button', { name: step.trigger });
    await expect(trigger).toBeVisible();
    await page.waitForTimeout(160);
    const box = await trigger.boundingBox();
    expect(box, `trigger visible for ${step.lang}`).not.toBeNull();
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await page
      .getByRole('banner')
      .getByRole('link', { name: step.label })
      .evaluate((el) => (el as HTMLAnchorElement).click());
    await expect(page).toHaveURL(step.url);
    await expect(page.locator('html')).toHaveAttribute('lang', step.lang);
    await page.waitForTimeout(200);

    const stats = await page.evaluate(() => {
      const win = window as unknown as { __rrVtCalls: number; __rrVtAnims: string[] };
      return { calls: win.__rrVtCalls, anims: win.__rrVtAnims, scrollY: window.scrollY };
    });

    expect(stats.calls, `startViewTransition calls after ${step.lang}`).toBeGreaterThan(previousCalls);
    previousCalls = stats.calls;
    expect(stats.anims.some((n) => n === 'rr-fade-in' || n === 'rr-fade-out')).toBe(true);
    expect(stats.anims.some((n) => n === 'rr-slide-in' || n === 'rr-slide-out')).toBe(false);
    expect(stats.anims.some((n) => n.startsWith('ERROR:'))).toBe(false);
    expect(Math.abs(stats.scrollY - startY), `scroll preserved near ${startY} after ${step.lang} (got ${stats.scrollY})`).toBeLessThan(220);
  }
});

test('track hero and logo rails never jump strokeDashoffset from 0 up to 1', async ({ page }) => {
  await page.addInitScript(() => {
    const win = window as unknown as { __rrRailSamples: number[][]; __rrRailDone: boolean };
    win.__rrRailSamples = [];
    win.__rrRailDone = false;
    let count = 0;
    const sample = () => {
      const rails = Array.from(document.querySelectorAll('.rr-track-rail, .rr-logo-rail'));
      if (rails.length > 0) {
        win.__rrRailSamples.push(
          rails.map((el) => Number.parseFloat(getComputedStyle(el).strokeDashoffset || '0')),
        );
      }
      count += 1;
      if (count < 45) requestAnimationFrame(sample);
      else win.__rrRailDone = true;
    };
    requestAnimationFrame(sample);
  });

  await page.goto('/');
  await page.waitForFunction(() => (window as unknown as { __rrRailDone: boolean }).__rrRailDone);

  const samples = await page.evaluate(
    () => (window as unknown as { __rrRailSamples: number[][] }).__rrRailSamples,
  );
  expect(samples.length).toBeGreaterThan(5);
  for (let i = 1; i < samples.length; i += 1) {
    const prev = samples[i - 1]!;
    const curr = samples[i]!;
    for (let r = 0; r < Math.min(prev.length, curr.length); r += 1) {
      const jump = curr[r]! - prev[r]!;
      expect(jump, `rail ${r} frame ${i}: ${prev[r]} -> ${curr[r]}`).toBeLessThanOrEqual(0.05);
    }
  }
});

test('rails are fully drawn when JS is disabled or reduced motion is preferred', async ({ browser }) => {
  const noJsCtx = await browser.newContext({ javaScriptEnabled: false });
  const noJsPage = await noJsCtx.newPage();
  await noJsPage.goto('/');
  const noJsOffsets = await noJsPage
    .locator('.rr-track-rail, .rr-logo-rail')
    .evaluateAll((els) => els.map((el) => Number.parseFloat(getComputedStyle(el).strokeDashoffset || '0')));
  expect(noJsOffsets.length).toBeGreaterThan(0);
  expect(noJsOffsets.every((v) => v === 0)).toBe(true);
  await noJsCtx.close();

  const rmCtx = await browser.newContext({ reducedMotion: 'reduce' });
  const rmPage = await rmCtx.newPage();
  await rmPage.goto('/');
  const rmOffsets = await rmPage
    .locator('.rr-track-rail, .rr-logo-rail')
    .evaluateAll((els) => els.map((el) => Number.parseFloat(getComputedStyle(el).strokeDashoffset || '0')));
  expect(rmOffsets.every((v) => v === 0)).toBe(true);
  await rmCtx.close();
});

test('clicking 5 links rapidly during transitions lands on the 5th page', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1200 });
  await page.goto('/');
  // Uses live routes on this branch (Glossary & Accessibility live in footer; /season, /venues, /horses, /jockeys wait for merge)
  const footer = page.getByRole('contentinfo');
  const header = page.getByRole('banner');
  const sequence = [
    { container: footer, name: 'Glossary' },
    { container: footer, name: 'Accessibility' },
    { container: header, name: 'Help' },
    { container: header, name: 'Royal Racing' },
    { container: footer, name: 'Accessibility' },
  ] as const;

  for (const step of sequence) {
    await step.container
      .getByRole('link', { name: step.name })
      .evaluate((el) => (el as HTMLAnchorElement).click());
    await page.waitForTimeout(40);
  }
  await expect(page).toHaveURL('/accessibility');
  await expect(page.getByRole('heading', { level: 1, name: 'Accessibility' })).toBeVisible();
});

test('CLS stays below 0.02 and reduced motion disables running transform animations', async ({ page }) => {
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
  for (const path of ['/', '/ja', '/vi']) {
    await page.goto(path, { waitUntil: 'networkidle' });
    await page.waitForTimeout(250);
    const cls = await page.evaluate(() => (window as unknown as { __rrCls: number }).__rrCls);
    expect(cls, `CLS on ${path}`).toBeLessThan(0.02);
  }

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('contentinfo').getByRole('link', { name: 'Glossary' }).click();
  await expect(page).toHaveURL('/glossary');
  const runningTransforms = await page.evaluate(() =>
    document.getAnimations().filter((anim) => {
      const frames = anim.effect && 'getKeyframes' in anim.effect ? (anim.effect as KeyframeEffect).getKeyframes() : [];
      return anim.playState === 'running' && frames.some((f) => 'transform' in f || 'translate' in f);
    }).length,
  );
  expect(runningTransforms).toBe(0);
});
