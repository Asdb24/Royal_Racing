import { expect, test } from '@playwright/test';

test('/en/... redirects with 308 to unprefixed canonical paths', async ({ request, baseURL }) => {
  const origin = baseURL ?? 'http://127.0.0.1:3100';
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
      expect((await page.title()).trim().length).toBeGreaterThan(0);

      const description = await page.locator('meta[name="description"]').getAttribute('content');
      expect(description?.trim().length ?? 0).toBeGreaterThan(0);

      const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
      expect(canonical).toBeDefined();
      expect(new URL(canonical!).pathname).toBe(path);

      const alternates = await page.locator('link[rel="alternate"][hreflang]').evaluateAll((els) =>
        Object.fromEntries(
          els.map((el) => [el.getAttribute('hreflang'), new URL(el.getAttribute('href')!).pathname]),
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
  const banner = page.getByRole('banner');
  await banner.getByRole('button', { name: 'Language: English, EN' }).click();
  const langGroup = banner.getByRole('group', { name: 'Language' });
  await expect(langGroup.getByRole('link', { name: 'English' })).toHaveAttribute('aria-current', 'page');

  await langGroup.getByRole('link', { name: '日本語' }).click();
  await expect(page).toHaveURL('/ja/glossary?term=g1');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');

  await banner.getByRole('button', { name: '表示言語：日本語' }).click();
  await banner.getByRole('link', { name: 'Tiếng Việt' }).click();
  await expect(page).toHaveURL('/vi/glossary?term=g1');
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi');

  await banner.getByRole('button', { name: 'Ngôn ngữ: Tiếng Việt, VI' }).click();
  await banner.getByRole('link', { name: 'English' }).click();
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
  const lineBreak = await page.evaluate(() => getComputedStyle(document.documentElement).lineBreak);
  expect(lineBreak).toBe('strict');
});

test('Japanese glossary puts ruby furigana only on kanji compounds', async ({ page }) => {
  await page.goto('/ja/glossary');
  const rubies = await page.locator('main dt ruby').evaluateAll((els) =>
    els.map((el) => {
      const clone = el.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('rt, rp').forEach((n) => n.remove());
      return clone.textContent?.trim() ?? '';
    }),
  );

  expect(rubies.length).toBeGreaterThan(0);
  for (const base of rubies) {
    expect(base, `ruby base "${base}" must be kanji only`).toMatch(/^[\u4E00-\u9FFF\u3005]+$/);
    expect(base).not.toMatch(/[\u30A0-\u30FF]/);
  }
  const dtTexts = await page.locator('main dt').allTextContents();
  expect(dtTexts.some((text) => text.includes('ハロン'))).toBe(true);
});

test('404 routes render localized document title without canonical or hreflang', async ({ page, request }) => {
  for (const [path, title] of [
    ['/abc', 'Page not found — Royal Racing'],
    ['/ja/abc', 'ページが見つかりません — Royal Racing'],
    ['/vi/abc', 'Không tìm thấy trang — Royal Racing'],
  ] as const) {
    const raw = await request.get(path);
    expect(raw.status(), `raw status for ${path}`).toBe(404);
    const html = await raw.text();
    expect(html, `canonical leaked in SSR HTML for ${path}`).not.toMatch(/<link[^>]*rel="canonical"/i);
    expect(html, `hreflang leaked in SSR HTML for ${path}`).not.toMatch(/<link[^>]*hreflang=/i);

    const res = await page.goto(path);
    expect(res?.status()).toBe(404);
    await expect(page).toHaveTitle(title);
    expect(await page.locator('link[rel="canonical"]').count()).toBe(0);
    expect(await page.locator('link[rel="alternate"][hreflang]').count()).toBe(0);
  }
});

test('responses do not set NEXT_LOCALE cookie', async ({ request }) => {
  for (const path of ['/', '/ja', '/vi', '/glossary', '/ja/glossary'] as const) {
    const res = await request.get(path);
    const setCookies = res.headersArray().filter((h) => h.name.toLowerCase() === 'set-cookie');
    expect(
      setCookies.some((h) => h.value.includes('NEXT_LOCALE=')),
      `unexpected NEXT_LOCALE Set-Cookie on ${path}`,
    ).toBe(false);
  }
});
