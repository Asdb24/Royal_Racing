import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const viewports = [320, 360, 768, 1024, 1200, 1440] as const;

for (const width of viewports) {
  test(`menu không đè nhau ở ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBe(true);
    const boxes = await page
      .getByRole('banner')
      .getByRole('link')
      .evaluateAll((els) =>
        els.filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect().toJSON()),
      );
    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) {
        expect(
          a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top,
        ).toBe(true);
      }
    }
  });
}

test('menu tiếng Nhật và tiếng Việt không đè nhau ở 1200px', async ({ page }) => {
  for (const path of ['/ja', '/vi']) {
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.goto(path);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBe(true);
    const boxes = await page
      .getByRole('banner')
      .getByRole('link')
      .evaluateAll((els) =>
        els.filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect().toJSON()),
      );
    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) {
        expect(
          a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top,
        ).toBe(true);
      }
    }
  }
});

test('đổi ngôn ngữ giữ trang, tham số và hash cho cả 3 ngôn ngữ', async ({ page }) => {
  await page.goto('/missing?country=JP#section');
  await page.getByRole('link', { name: '日本語' }).click();
  await expect(page).toHaveURL('/ja/missing?country=JP#section');

  await page.getByRole('link', { name: 'Tiếng Việt' }).click();
  await expect(page).toHaveURL('/vi/missing?country=JP#section');

  await page.getByRole('link', { name: 'English' }).click();
  await expect(page).toHaveURL('/missing?country=JP#section');
});

test('404 đúng ngôn ngữ và vẫn có menu', async ({ page }) => {
  const cases = [
    { path: '/abc', heading: 'Page not found' },
    { path: '/ja/abc', heading: 'ページが見つかりません' },
    { path: '/vi/abc', heading: 'Không tìm thấy trang' },
  ];

  for (const item of cases) {
    const res = await page.goto(item.path);
    expect(res?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: item.heading })).toBeVisible();
    await expect(page.getByRole('banner')).toBeVisible();
  }
});

test('mọi trang ghi rõ là demo', async ({ page }) => {
  const cases = [
    {
      path: '/',
      text: 'No real tickets are sold. Not affiliated with any race organiser',
    },
    {
      path: '/ja',
      text: '実際の指定席・入場券の販売は行っておらず、各主催者とは一切関係ありません',
    },
    {
      path: '/vi',
      text: 'Không bán vé thật, không liên kết với ban tổ chức',
    },
  ];

  for (const item of cases) {
    await page.goto(item.path);
    await expect(page.getByRole('contentinfo')).toContainText(item.text);
  }
});

test('không lỗi tiếp cận WCAG 2.2 AAA trên cả 3 ngôn ngữ', async ({ page }) => {
  for (const path of ['/', '/ja', '/vi', '/vi/abc']) {
    await page.goto(path);
    const result = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'wcag2aaa'])
      .analyze();
    expect(result.violations).toEqual([]);
  }
});

test('mọi liên kết và nút hiển thị đạt tối thiểu 44x44px (WCAG 2.5.5)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const smallTargets = await page
    .locator('header a, main a, main button')
    .evaluateAll((els) =>
      els
        .filter((el) => el.checkVisibility())
        .map((el) => {
          const rect = el.getBoundingClientRect();
          return {
            text: el.textContent?.trim() ?? '',
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          };
        })
        .filter((item) => item.width < 44 || item.height < 44),
    );
  expect(smallTargets).toEqual([]);
});
