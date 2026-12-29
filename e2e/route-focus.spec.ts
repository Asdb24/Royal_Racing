import { expect, test, type Page } from '@playwright/test';

const FRAME_DELAY_MS = 1_200;

/** A slow computer draws its next frame late, and the site moves focus to the heading in that frame. */
async function openRacecourseWithLateFrames(page: Page): Promise<void> {
  await page.addInitScript((delay) => {
    const nextFrame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) =>
      /\/venues\/.+/.test(window.location.pathname)
        ? (window.setTimeout(() => nextFrame(callback), delay) as unknown as number)
        : nextFrame(callback);
  }, FRAME_DELAY_MS);
  await page.goto('/venues');
  await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
  await page.locator('main a[href^="/venues/"]').first().focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/venues\/.+/);
  await expect(page.locator('main h1')).toBeVisible();
}

const isInMain = () => document.activeElement?.closest('main') !== null && document.activeElement !== document.body;
const isHeading = () => document.activeElement?.tagName === 'H1';

test('a new page moves focus to its heading and announces it', async ({ page }) => {
  await openRacecourseWithLateFrames(page);
  await expect.poll(() => page.evaluate(isHeading)).toBe(true);
  const name = (await page.locator('main h1').innerText()).split('\n')[0]!;
  await expect(page.getByRole('status').filter({ hasText: name }).first()).toBeAttached();
});

test('a new page leaves focus where a quick keyboard user already moved it', async ({ page }) => {
  await openRacecourseWithLateFrames(page);
  for (let i = 0; i < 30; i += 1) {
    await page.keyboard.press('Tab');
    if (await page.evaluate(isInMain)) break;
  }
  expect(await page.evaluate(isInMain)).toBe(true);
  expect(await page.evaluate(isHeading)).toBe(false);
  await page.evaluate(() => document.activeElement!.setAttribute('data-chosen', '1'));

  const name = (await page.locator('main h1').innerText()).split('\n')[0]!;
  await expect(page.getByRole('status').filter({ hasText: name }).first()).toBeAttached();
  expect(await page.evaluate(() => document.activeElement?.hasAttribute('data-chosen'))).toBe(true);
});
