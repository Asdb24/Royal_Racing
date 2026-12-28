import { expect, test, type Page } from '@playwright/test';

async function waitForHydration(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const link = document.querySelector('header a[hreflang]');
    const input = document.querySelector('footer input[name="rr-stop-motion"]');
    return (
      link !== null &&
      Object.keys(link).some((key) => key.startsWith('__reactProps')) &&
      input !== null &&
      Object.keys(input).some((key) => key.startsWith('__reactProps'))
    );
  });
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
}

async function readPrefsState(page: Page) {
  return page.evaluate(() => ({
    dataset: {
      size: document.documentElement.dataset.size ?? null,
      contrast: document.documentElement.dataset.contrast ?? null,
      motion: document.documentElement.dataset.motion ?? null,
    },
    checkedSize:
      [...document.querySelectorAll<HTMLInputElement>('input[name="rr-text-size"]')].find(
        (el) => el.checked,
      )?.value ?? null,
    hc: document.querySelector<HTMLInputElement>('input[name="rr-high-contrast"]')?.checked ?? null,
    nm: document.querySelector<HTMLInputElement>('input[name="rr-stop-motion"]')?.checked ?? null,
  }));
}

test('DisplayPrefs footer controls stay synced with DOM after locale switch and Back', async ({ page }) => {
  await page.goto('/glossary');
  await waitForHydration(page);
  await page.getByRole('banner').getByRole('button', { name: 'Language: English, EN' }).click();
  await page.getByRole('banner').getByRole('link', { name: '日本語' }).click();
  await expect(page).toHaveURL('/ja/glossary');

  await page.getByText('特大').click();
  await page.getByText('高コントラスト').click();
  await page.getByText('動きを止める').click();
  await expect(page.locator('html')).toHaveAttribute('data-size', 'largest');
  await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'off');

  await page.goBack();
  await expect(page).toHaveURL('/glossary');
  await page.waitForTimeout(150);

  expect(await readPrefsState(page)).toEqual({
    dataset: { size: 'largest', contrast: 'high', motion: 'off' },
    checkedSize: 'largest',
    hc: true,
    nm: true,
  });
});

test('DisplayPrefs syncs across tabs in the same browser context', async ({ context }) => {
  const page1 = await context.newPage();
  const page2 = await context.newPage();
  await page1.goto('/');
  await page2.goto('/glossary');
  await Promise.all([waitForHydration(page1), waitForHydration(page2)]);

  await page2.getByText('Largest').click();
  await page2.getByText('High contrast').click();

  await expect.poll(() => readPrefsState(page1)).toEqual({
    dataset: { size: 'largest', contrast: 'high', motion: null },
    checkedSize: 'largest',
    hc: true,
    nm: false,
  });
});

test('DisplayPrefs syncs on pageshow (bfcache restore) from cookie', async ({ page }) => {
  await page.goto('/');
  await waitForHydration(page);

  await page.evaluate(() => {
    const encoded = encodeURIComponent('size=large&contrast=high&motion=off');
    document.cookie = `rr_prefs=${encoded}; Path=/; Max-Age=31536000; SameSite=Lax`;
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });

  await expect.poll(() => readPrefsState(page)).toEqual({
    dataset: { size: 'large', contrast: 'high', motion: 'off' },
    checkedSize: 'large',
    hc: true,
    nm: true,
  });
});

test('DisplayPrefs works in-session with zero errors when document.cookie is blocked', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  await page.addInitScript(() => {
    Object.defineProperty(Document.prototype, 'cookie', {
      configurable: true,
      get() {
        throw new DOMException('Cookies blocked', 'SecurityError');
      },
      set() {
        throw new DOMException('Cookies blocked', 'SecurityError');
      },
    });
  });

  await page.goto('/');
  await waitForHydration(page);
  await page.getByText('Largest').click();
  await page.getByText('High contrast').click();
  await page.getByText('Stop motion').click();

  await page.getByRole('contentinfo').getByRole('link', { name: 'Glossary' }).click();
  await expect(page).toHaveURL('/glossary');
  expect(await readPrefsState(page)).toEqual({
    dataset: { size: 'largest', contrast: 'high', motion: 'off' },
    checkedSize: 'largest',
    hc: true,
    nm: true,
  });
  expect(pageErrors).toEqual([]);
});
