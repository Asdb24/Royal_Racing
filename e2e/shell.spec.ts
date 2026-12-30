import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const viewports = [320, 360, 768, 1024, 1200, 1280, 1440] as const;

async function assertNoHeaderOverlap(page: Page) {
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

for (const width of viewports) {
  test(`menu không đè nhau ở ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await assertNoHeaderOverlap(page);
  });
}

test('menu tiếng Nhật và tiếng Việt không đè nhau ở 1024px đến 1280px', async ({ page }) => {
  for (const path of ['/ja', '/vi']) {
    for (const width of [1024, 1200, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(path);
      await assertNoHeaderOverlap(page);
    }
  }
});

/** The server never sees the hash, so only the page's scripts can carry it over. */
async function openLanguageMenu(page: Page, name: string): Promise<void> {
  await page.waitForFunction(() => document.documentElement.dataset.motionReady === '1');
  await page.getByRole('banner').getByRole('button', { name }).click();
}

test('đổi ngôn ngữ giữ trang, tham số và hash cho cả 3 ngôn ngữ', async ({ page }) => {
  await page.goto('/missing?country=JP#section');
  await openLanguageMenu(page, 'Language: English, EN');
  await page.getByRole('link', { name: '日本語' }).click();
  await expect(page).toHaveURL('/ja/missing?country=JP#section');

  await openLanguageMenu(page, '表示言語：日本語');
  await page.getByRole('link', { name: 'Tiếng Việt' }).click();
  await expect(page).toHaveURL('/vi/missing?country=JP#section');

  await openLanguageMenu(page, 'Ngôn ngữ: Tiếng Việt, VI');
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
      text: 'no real tickets are sold, and it is not affiliated with any race organiser',
    },
    {
      path: '/ja',
      text: '実際のチケットは販売していません。各競馬主催者とは一切関係ありません',
    },
    {
      path: '/vi',
      text: 'không bán vé thật và không liên kết với bất kỳ ban tổ chức nào',
    },
  ];

  for (const item of cases) {
    await page.goto(item.path);
    await expect(page.getByRole('contentinfo')).toContainText(item.text);
  }
});

test('không lỗi tiếp cận WCAG 2.2 AAA và best-practice trên cả 3 ngôn ngữ', async ({ page }) => {
  const paths = [
    '/',
    '/ja',
    '/vi',
    '/glossary',
    '/ja/glossary',
    '/vi/glossary',
    '/accessibility',
    '/ja/accessibility',
    '/vi/accessibility',
    '/help',
    '/ja/help',
    '/vi/help',
    '/vi/abc',
  ];

  for (const path of paths) {
    await page.goto(path);
    const result = await new AxeBuilder({ page })
      .withTags([
        'wcag2a',
        'wcag2aa',
        'wcag2aaa',
        'wcag21a',
        'wcag21aa',
        'wcag22aa',
        'best-practice',
      ])
      .analyze();
    expect(result.violations, `Axe violations on ${path}`).toEqual([]);
  }
});

test('mọi liên kết và nút hiển thị đạt tối thiểu 44x44px (WCAG 2.5.5)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const path of ['/', '/glossary', '/accessibility', '/help']) {
    await page.goto(path);
    const smallTargets = await page
      .locator('header a:not(.sr-only), header button, header summary, main a, main button, footer a, footer label')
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
    expect(smallTargets, `Small targets on ${path}`).toEqual([]);
  }
});
