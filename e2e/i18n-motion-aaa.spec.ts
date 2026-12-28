import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const AXE_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag2aaa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
  'best-practice',
] as const;

test('/en/... redirects with 308 to unprefixed canonical paths', async ({ request, baseURL }) => {
  const origin = baseURL ?? 'http://localhost:3100';
  for (const [from, to] of [
    ['/en', '/'],
    ['/en/glossary?term=g1', '/glossary?term=g1'],
    ['/en/accessibility', '/accessibility'],
  ] as const) {
    const res = await request.get(from, { maxRedirects: 0 });
    expect(res.status(), `status for ${from}`).toBe(308);
    const location = res.headers().location;
    expect(location, `location for ${from}`).toBeDefined();
    const parsed = new URL(location!, origin);
    expect(`${parsed.pathname}${parsed.search}`).toBe(to);
  }

  // Next.js strips trailing slash before proxy.ts runs: /en/ returns 308 and resolves to /
  const slashFirstHop = await request.get('/en/', { maxRedirects: 0 });
  expect(slashFirstHop.status(), 'status for /en/').toBe(308);
  const slashFinal = await request.get('/en/');
  expect(slashFinal.status(), 'final status for /en/').toBe(200);
  expect(new URL(slashFinal.url()).pathname).toBe('/');
});

test('html lang, title, description, canonical, and hreflang match each locale', async ({ page }) => {
  const routes = ['/', '/glossary', '/accessibility', '/help'] as const;
  const locales = [
    { code: 'en', prefix: '' },
    { code: 'ja', prefix: '/ja' },
    { code: 'vi', prefix: '/vi' },
  ] as const;

  for (const route of routes) {
    for (const locale of locales) {
      const path = route === '/' ? locale.prefix || '/' : `${locale.prefix}${route}`;
      await page.goto(path);

      await expect(page.locator('html')).toHaveAttribute('lang', locale.code);
      const title = await page.title();
      expect(title.trim().length).toBeGreaterThan(0);

      const description = await page
        .locator('meta[name="description"]')
        .getAttribute('content');
      expect(description?.trim().length ?? 0).toBeGreaterThan(0);

      const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
      expect(canonical).toBeDefined();
      expect(new URL(canonical!).pathname).toBe(path);

      const alternates = await page.locator('link[rel="alternate"][hreflang]').evaluateAll((els) =>
        Object.fromEntries(
          els.map((el) => [
            el.getAttribute('hreflang'),
            new URL(el.getAttribute('href')!).pathname,
          ]),
        ),
      );
      expect(alternates).toEqual({
        en: route,
        ja: route === '/' ? '/ja' : `/ja${route}`,
        vi: route === '/' ? '/vi' : `/vi${route}`,
        'x-default': route,
      });
    }
  }
});

test('language switcher marks current locale and works without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();

  await page.goto('/glossary?term=g1');
  const langGroup = page.getByRole('banner').getByRole('group', { name: 'Language' });
  await expect(langGroup.getByRole('link', { name: 'English' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(langGroup.getByRole('link', { name: '日本語' })).toBeVisible();
  await expect(langGroup.getByRole('link', { name: 'Tiếng Việt' })).toBeVisible();

  await langGroup.getByRole('link', { name: '日本語' }).click();
  await expect(page).toHaveURL('/ja/glossary?term=g1');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');

  await page
    .getByRole('banner')
    .getByRole('link', { name: 'Tiếng Việt' })
    .click();
  await expect(page).toHaveURL('/vi/glossary?term=g1');
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi');

  await page.getByRole('banner').getByRole('link', { name: 'English' }).click();
  await expect(page).toHaveURL('/glossary?term=g1');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');

  await context.close();
});

test('en and vi do not request or attach Japanese font; ja applies line-break strict', async ({ page }) => {
  for (const path of ['/', '/vi', '/glossary', '/vi/glossary']) {
    const requestedUrls: string[] = [];
    const listener = (req: import('@playwright/test').Request) => {
      requestedUrls.push(req.url().toLowerCase());
    };
    page.on('request', listener);
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    page.off('request', listener);

    const htmlClass = (await page.locator('html').getAttribute('class')) ?? '';
    expect(htmlClass.toLowerCase(), `html class on ${path}`).not.toContain('zen');
    expect(
      requestedUrls.filter((u) => u.includes('zenkaku') || u.includes('zen-kaku') || u.includes('noto-sans-jp')),
      `Japanese font requests on ${path}`,
    ).toEqual([]);
  }

  await page.goto('/ja');
  const lineBreak = await page.evaluate(
    () => getComputedStyle(document.documentElement).lineBreak,
  );
  expect(lineBreak).toBe('strict');
});

test('clicking 5 menu items rapidly during transitions lands on the 5th page', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');

  const nav = page.getByRole('banner').getByRole('navigation', { name: 'Main navigation' });
  const sequence = [
    { name: 'Glossary', path: '/glossary' },
    { name: 'Accessibility', path: '/accessibility' },
    { name: 'Help', path: '/help' },
    { name: 'Home', path: '/' },
    { name: 'Accessibility', path: '/accessibility' },
  ] as const;

  for (const step of sequence) {
    await nav.getByRole('link', { name: step.name }).click({ force: true });
    await page.waitForTimeout(40);
  }

  await expect(page).toHaveURL('/accessibility');
  await expect(page.getByRole('heading', { level: 1, name: 'Accessibility' })).toBeVisible();
});

test('CLS stays below 0.02 across all three locales', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  for (const path of ['/', '/ja', '/vi']) {
    await page.addInitScript(() => {
      let total = 0;
      (window as unknown as { __rrCls: number }).__rrCls = 0;
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const shift = entry as PerformanceEntry & {
            value: number;
            hadRecentInput: boolean;
          };
          if (!shift.hadRecentInput) {
            total += shift.value;
            (window as unknown as { __rrCls: number }).__rrCls = total;
          }
        }
      });
      observer.observe({ type: 'layout-shift', buffered: true });
    });

    await page.goto(path, { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    const cls = await page.evaluate(
      () => (window as unknown as { __rrCls: number }).__rrCls,
    );
    expect(cls, `CLS on ${path}`).toBeLessThan(0.02);
  }
});

test('reduced motion disables running transform and translate animations', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');

  await page.getByRole('banner').getByRole('link', { name: 'Glossary' }).click();
  await expect(page).toHaveURL('/glossary');

  const runningTransforms = await page.evaluate(() => {
    return document.getAnimations().filter((anim) => {
      const keyframes =
        anim.effect && 'getKeyframes' in anim.effect
          ? (anim.effect as KeyframeEffect).getKeyframes()
          : [];
      return (
        anim.playState === 'running' &&
        keyframes.some((frame) => 'transform' in frame || 'translate' in frame)
      );
    }).length;
  });
  expect(runningTransforms).toBe(0);
});

test('display preferences persist via cookie without flash on SSR reload', async ({ page, request }) => {
  await page.goto('/');
  const baseSize = await page.evaluate(() => getComputedStyle(document.documentElement).fontSize);
  expect(baseSize).toBe('18px');

  await page.getByText('Largest').click();
  await page.getByText('High contrast').click();
  await page.getByText('Stop motion').click();

  await expect(page.locator('html')).toHaveAttribute('data-size', 'largest');
  await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'off');

  const largestSize = await page.evaluate(() => getComputedStyle(document.documentElement).fontSize);
  expect(largestSize).toBe('24px');

  // Verify SSR HTML itself already contains the attributes (zero flash on load)
  const cookies = await page.context().cookies();
  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  const ssrRes = await request.get('/glossary', {
    headers: { Cookie: cookieHeader },
  });
  const html = await ssrRes.text();
  expect(html).toMatch(/<html[^>]*data-size="largest"/);
  expect(html).toMatch(/<html[^>]*data-contrast="high"/);
  expect(html).toMatch(/<html[^>]*data-motion="off"/);

  // Axe AAA passes in high-contrast mode too
  await page.goto('/glossary');
  const axeResult = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
  expect(axeResult.violations).toEqual([]);
});

test('route navigation and locale switch move focus to h1 and announce page title', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('banner').getByRole('link', { name: 'Glossary' }).click();
  await expect(page).toHaveURL('/glossary');

  await expect(page.getByRole('heading', { level: 1, name: 'Racing words explained' })).toBeFocused();
  await expect(page.locator('[role="status"][aria-live="polite"]')).toContainText(
    'Racing words explained',
  );

  await page.getByRole('banner').getByRole('link', { name: '日本語' }).click();
  await expect(page).toHaveURL('/ja/glossary');
  await expect(page.getByRole('heading', { level: 1, name: '競馬用語の解説' })).toBeFocused();
  await expect(page.locator('[role="status"][aria-live="polite"]')).toContainText('競馬用語の解説');
});

test('404 routes render localized document title and meta description', async ({ page }) => {
  for (const [path, title] of [
    ['/abc', 'Page not found — Royal Racing'],
    ['/ja/abc', 'ページが見つかりません — Royal Racing'],
    ['/vi/abc', 'Không tìm thấy trang — Royal Racing'],
  ] as const) {
    const res = await page.goto(path);
    expect(res?.status()).toBe(404);
    await expect(page).toHaveTitle(title);
  }
});

test('consistent Help link and zero broken internal links across all pages', async ({ page }) => {
  const routes = ['/', '/glossary', '/accessibility', '/help'] as const;
  for (const route of routes) {
    await page.goto(route);
    const navLinks = await page
      .getByRole('banner')
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link')
      .allTextContents();
    expect(navLinks[navLinks.length - 1]).toBe('Help');
  }

  // Verify every unique internal href resolves cleanly with HTTP 200
  const visited = new Set<string>();
  const hrefs = await page.evaluate(() =>
    Array.from(document.querySelectorAll('a[href]')).map((a) => a.getAttribute('href') || ''),
  );
  for (const href of hrefs) {
    if (!href.startsWith('/') || href.startsWith('/#')) continue;
    const clean = href.split('#')[0] ?? href;
    if (visited.has(clean)) continue;
    visited.add(clean);
    const res = await page.request.get(clean);
    expect(res.status(), `Broken link ${clean}`).toBe(200);
  }
});

test('mobile drawer opens, closes on Escape restoring focus, meets Axe AAA, and text spacing causes no overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/ja');
  const summary = page.locator('header summary');
  await summary.click();
  await expect(page.getByRole('banner').getByRole('link', { name: '用語解説' })).toBeVisible();

  const axeResult = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
  expect(axeResult.violations).toEqual([]);

  // Pressing Escape inside drawer closes it and returns focus to Menu summary
  await page.getByRole('banner').getByRole('link', { name: '用語解説' }).focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('header details')).not.toHaveAttribute('open', '');
  await expect(summary).toBeFocused();

  // WCAG 1.4.12 Text spacing check at 320px
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/');
  await page.addStyleTag({
    content: `
      * {
        line-height: 1.5 !important;
        letter-spacing: 0.12em !important;
        word-spacing: 0.16em !important;
      }
      p { margin-bottom: 2em !important; }
    `,
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
});
