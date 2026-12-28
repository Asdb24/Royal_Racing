import { expect, test } from '@playwright/test';

const HOMES = ['/', '/ja', '/vi'] as const;
const MIN_GAP_PX = 24;

for (const path of HOMES) {
  test(`desktop header keeps the brand and menu links clearly apart on ${path}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(path);

    const gaps = await page.evaluate(() => {
      const textBox = (element: Element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getBoundingClientRect();
      };
      const boxes = [...document.querySelectorAll('.rr-header-logo, .rr-desktop-nav > a')].map(textBox);
      return boxes.slice(1).map((box, index) => Math.round(box.left - boxes[index]!.right));
    });

    expect(gaps.length).toBeGreaterThanOrEqual(4);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(MIN_GAP_PX);
  });

  test(`open mobile menu spans the full header width on ${path}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path);
    await page.locator('header summary').click();

    const widths = await page.evaluate(() => ({
      bar: document.querySelector('.rr-header-bar')!.getBoundingClientRect().width,
      menu: document.querySelector('.rr-mobile-menu > div')!.getBoundingClientRect().width,
    }));

    expect(Math.abs(widths.bar - widths.menu)).toBeLessThanOrEqual(1);
  });
}
