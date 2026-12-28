import { expect, test, type Locator } from '@playwright/test';

test('a language menu opened before React starts is announced as open', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/_next/static/**/*.js', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/glossary', { waitUntil: 'commit' });
  const trigger = page.getByRole('banner').getByRole('button', { name: 'Language: English, EN' });
  await trigger.click();
  await expect(page.getByRole('banner').getByRole('link', { name: '日本語' })).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');

  release();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
});

test('the header stays in view when the language changes in the middle of a page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/glossary', { waitUntil: 'networkidle' });
  const header = page.locator('.rr-site-header');
  await page.evaluate(() => window.scrollTo(0, 900));
  await expect(header).toHaveAttribute('data-hidden', 'true');
  await page.evaluate(() => window.scrollTo(0, 860));
  await expect(header).toHaveAttribute('data-hidden', 'false');
  await page.waitForTimeout(300);

  // Real mouse clicks: locator.click() scrolls the page first and hides the header by itself.
  const clickCentre = async (locator: Locator) => {
    const box = (await locator.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  };
  await clickCentre(page.getByRole('button', { name: 'Language: English, EN' }));
  const japanese = header.getByRole('link', { name: '日本語' });
  await expect(japanese).toBeVisible();
  await page.waitForTimeout(250);
  await clickCentre(japanese);
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await expect(page.locator('main h1')).toBeFocused();
  await page.waitForTimeout(500);
  await expect(header).toHaveAttribute('data-hidden', 'false');

  await page.mouse.wheel(0, 200);
  await expect(header).toHaveAttribute('data-hidden', 'true');
});
