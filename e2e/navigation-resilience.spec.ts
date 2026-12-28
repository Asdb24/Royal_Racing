import { expect, test, type Page } from '@playwright/test';

async function waitForHydration(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const link = document.querySelector('header a[hreflang]');
    return link !== null && Object.keys(link).some((key) => key.startsWith('__reactProps'));
  });
}

test('LocaleSwitch preserves #hash after Link navigation and immediate replaceState', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/glossary');
  await waitForHydration(page);

  await page.getByRole('contentinfo').getByRole('link', { name: 'How to buy' }).click();
  await expect(page).toHaveURL('/#how-to-buy');
  await expect(page.locator('header .rr-lang-popover a[hreflang="ja"]')).toHaveAttribute('href', '/ja#how-to-buy');

  await page.getByRole('banner').getByRole('button', { name: 'Language: English, EN' }).click();
  await page.getByRole('banner').getByRole('link', { name: '日本語' }).click();
  await expect(page).toHaveURL('/ja#how-to-buy');
  await expect(page.locator('#how-to-buy')).toBeFocused();

  await page.goto('/');
  await waitForHydration(page);
  await page.evaluate(() => {
    history.replaceState(null, '', '/#how-to-buy');
    document.querySelector<HTMLButtonElement>('header button.rr-lang-trigger')?.click();
    document.querySelector<HTMLAnchorElement>('header .rr-lang-popover a[hreflang="ja"]')?.click();
  });
  await expect(page).toHaveURL('/ja#how-to-buy');
});

test('locale switch and Back keep focus, announcement, and scroll when sessionStorage is blocked', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() {
        throw new DOMException('Blocked', 'SecurityError');
      },
    });
  });

  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/glossary');
  await waitForHydration(page);
  await page.evaluate(() => window.scrollTo({ top: 500, behavior: 'instant' }));
  await page.waitForTimeout(80);
  await page.evaluate(() => window.scrollBy({ top: -24, behavior: 'instant' }));
  await page.waitForFunction(() => {
    const h = document.querySelector('header.rr-site-header');
    return h !== null && h.getAttribute('data-hidden') === 'false' && h.getBoundingClientRect().top >= -0.01;
  });

  await page.getByRole('banner').getByRole('button', { name: 'Language: English, EN' }).click();
  await page.getByRole('banner').getByRole('link', { name: '日本語' }).evaluate((el) => (el as HTMLAnchorElement).click());
  await expect(page).toHaveURL('/ja/glossary');
  await expect(page.locator('main h1')).toBeFocused();
  await expect(page.locator('[role="status"][aria-live="polite"]')).not.toHaveText('');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200);

  await page.goBack();
  await expect(page).toHaveURL('/glossary');
  await expect(page.locator('main h1')).toBeFocused();
  await expect(page.locator('[role="status"][aria-live="polite"]')).toContainText('Racing words explained');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
  expect(pageErrors).toEqual([]);
});

test('mobile menu closes on Back and globe popover closes when clicking the current locale', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await waitForHydration(page);

  await page.locator('header summary').click();
  await page.getByRole('banner').getByRole('link', { name: 'Help' }).click();
  await expect(page).toHaveURL('/help');
  await expect(page.getByRole('heading', { level: 1, name: 'Help' })).toBeFocused();

  await page.locator('header summary').click();
  await expect(page.locator('header details')).toHaveAttribute('open', '');
  await page.goBack();
  await expect(page).toHaveURL('/');
  await expect(page.locator('header details')).not.toHaveAttribute('open', '');

  await page.goto('/ja');
  await waitForHydration(page);
  const trigger = page.getByRole('banner').getByRole('button', { name: '表示言語：日本語' });
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('banner').getByRole('link', { name: '日本語' }).click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('header .rr-lang-popover')).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('target-bound locale flag does not leak scroll onto another link', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/glossary');
  await waitForHydration(page);
  await page.evaluate(() => {
    window.scrollTo({ top: 500, behavior: 'instant' });
    sessionStorage.setItem('rr_locale_switch', '/ja/glossary');
    sessionStorage.setItem('rr_locale_scroll', JSON.stringify({ targetPath: '/ja/glossary', scrollY: 500, ratio: 0.5 }));
  });
  await page.getByRole('banner').getByRole('link', { name: 'Help' }).click();
  await expect(page).toHaveURL('/help');
  await expect(page.getByRole('heading', { level: 1, name: 'Help' })).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('rr_locale_switch'))).toBeNull();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('rr_locale_scroll'))).toBeNull();

  await page.goto('/glossary');
  await waitForHydration(page);
  await page.evaluate(() => {
    window.scrollTo({ top: 500, behavior: 'instant' });
    sessionStorage.setItem('rr_locale_switch', '1');
    sessionStorage.setItem('rr_locale_scroll', JSON.stringify({ scrollY: 500, ratio: 0.5 }));
  });
  await page.getByRole('banner').getByRole('link', { name: 'Help' }).click();
  await expect(page).toHaveURL('/help');
  await expect(page.getByRole('heading', { level: 1, name: 'Help' })).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('rr_locale_switch'))).toBeNull();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('rr_locale_scroll'))).toBeNull();
});

test('recovers from corrupted scroll storage and QuotaExceededError in pre-paint script', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/glossary');
  await waitForHydration(page);

  await page.evaluate(() => {
    sessionStorage.setItem('rr_scroll_map', 'null');
    sessionStorage.setItem('rr_locale_scroll', '123');
    window.scrollTo({ top: 450, behavior: 'instant' });
  });
  await page.waitForTimeout(100);
  await page.getByRole('contentinfo').getByRole('link', { name: 'Help' }).click();
  await expect(page).toHaveURL('/help');
  await page.goBack();
  await expect(page).toHaveURL('/glossary');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
  const mapRaw = await page.evaluate(() => sessionStorage.getItem('rr_scroll_map') ?? '');
  const parsedMap: unknown = JSON.parse(mapRaw);
  expect(typeof parsedMap === 'object' && parsedMap !== null && !Array.isArray(parsedMap)).toBe(true);

  const quotaPage = await page.context().newPage();
  quotaPage.on('pageerror', (err) => pageErrors.push(String(err)));
  await quotaPage.addInitScript(() => {
    const win = window as unknown as { __draw?: { logo: string | null; track: string | null } };
    Storage.prototype.getItem = () => null;
    Storage.prototype.setItem = () => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    };
    document.addEventListener('DOMContentLoaded', () => {
      win.__draw = {
        logo: document.documentElement.dataset.logoDraw ?? null,
        track: document.documentElement.dataset.trackDraw ?? null,
      };
    });
  });
  await quotaPage.goto('/');
  expect(
    await quotaPage.evaluate(() => (window as unknown as { __draw?: { logo: string | null; track: string | null } }).__draw),
  ).toEqual({ logo: '1', track: '1' });
  await quotaPage.close();
  expect(pageErrors).toEqual([]);
});
