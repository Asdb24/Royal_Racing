import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

for (const width of [360, 768, 1024, 1200, 1440]) {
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

test('đổi ngôn ngữ giữ trang và tham số', async ({ page }) => {
  await page.goto('/khong-co?country=JP');
  await page.getByRole('link', { name: 'English' }).click();
  await expect(page).toHaveURL('/en/khong-co?country=JP');
});

test('404 đúng ngôn ngữ và vẫn có menu', async ({ page }) => {
  const res = await page.goto('/en/abc');
  expect(res?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(page.getByRole('banner')).toBeVisible();
});

test('mọi trang ghi rõ là demo', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('contentinfo')).toContainText(
    'Không bán vé thật, không liên kết với ban tổ chức',
  );
});

test('không lỗi tiếp cận', async ({ page }) => {
  await page.goto('/');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
