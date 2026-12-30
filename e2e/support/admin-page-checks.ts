import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag2aaa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const MIN_FONT_PX = 16;
const MIN_TARGET_PX = 44;

/** A button that has just become usable is still changing colour, and axe would measure the colour in between. */
export async function waitForSettledColours(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document.getAnimations().every(
      (animation) =>
        animation.playState !== 'running' ||
        animation.timeline !== document.timeline ||
        animation.effect?.getComputedTiming().endTime === Infinity,
    ),
  );
}

export async function expectAxeClean(page: Page, label: string): Promise<void> {
  await waitForSettledColours(page);
  const result = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(result.violations, `axe AAA on ${label}`).toEqual([]);
}

export async function expectNoSidewaysScroll(page: Page, label: string): Promise<void> {
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  expect(fits, `no horizontal overflow on ${label}`).toBe(true);
}

/** Text of at least 16px, and links, buttons and fields of at least 44 by 44px, inside `within`. */
export async function expectReadableAndTappable(page: Page, label: string, within = 'main'): Promise<void> {
  await expect(page.locator(within).first(), `${within} on ${label}`).toBeVisible();
  const tooSmall = await page.evaluate(({ minFont, minTarget, root }) => {
    const main = document.querySelector(root)!;
    const isShown = (el: Element) => {
      const { width, height } = el.getBoundingClientRect();
      return width > 1 && height > 1 && el.checkVisibility({ visibilityProperty: true }) && !el.closest('.sr-only');
    };
    const texts: string[] = [];
    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim();
      const el = node.parentElement;
      if (!text || !el || !isShown(el)) continue;
      const size = Number.parseFloat(getComputedStyle(el).fontSize);
      if (size < minFont) texts.push(`${text.slice(0, 40)}: ${size}px`);
    }
    const controls = 'a, button, summary, select, textarea, input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])';
    const targets = [...main.querySelectorAll(controls)].filter(isShown).flatMap((el) => {
      const { width, height } = el.getBoundingClientRect();
      const name = (el.textContent || el.getAttribute('name') || '').trim().slice(0, 30);
      // Layout rounds to fractions of a pixel.
      return Math.min(width, height) < minTarget - 0.1 ? [`${name}: ${width.toFixed(1)} x ${height.toFixed(1)}`] : [];
    });
    return { texts, targets };
  }, { minFont: MIN_FONT_PX, minTarget: MIN_TARGET_PX, root: within });
  expect(tooSmall.texts, `text of at least ${MIN_FONT_PX}px on ${label}`).toEqual([]);
  expect(tooSmall.targets, `targets of at least ${MIN_TARGET_PX}px on ${label}`).toEqual([]);
}
