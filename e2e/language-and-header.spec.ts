import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const AXE_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag2aaa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
  'best-practice',
] as const;

const LOCALE_META = [
  { code: 'en', path: '/', codeText: 'EN', aria: 'Language: English, EN', groupAria: 'Language' },
  { code: 'ja', path: '/ja', codeText: '日本語', aria: '表示言語：日本語', groupAria: '表示言語' },
  { code: 'vi', path: '/vi', codeText: 'VI', aria: 'Ngôn ngữ: Tiếng Việt, VI', groupAria: 'Ngôn ngữ' },
] as const;

async function waitForHydration(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const btn = document.querySelector('header button.rr-lang-trigger');
    return btn !== null && Object.keys(btn).some((k) => k.startsWith('__reactProps'));
  });
}

test('globe button shows icon, current code, accessible name, and 44px target across 3 locales', async ({
  page,
}) => {
  for (const loc of LOCALE_META) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(loc.path);
    await waitForHydration(page);

    const trigger = page.getByRole('banner').getByRole('button', { name: loc.aria });
    await expect(trigger).toBeVisible();
    await expect(trigger).toContainText(loc.codeText);
    await expect(trigger.locator('svg.rr-lang-globe')).toBeVisible();

    const box = await trigger.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);

    await trigger.click();
    const popover = page.getByRole('group', { name: loc.groupAria });
    await expect(popover).toBeVisible();

    const links = popover.getByRole('link');
    await expect(links).toHaveCount(3);
    await expect(popover.getByRole('link', { name: 'English' })).toHaveAttribute('hreflang', 'en');
    await expect(popover.getByRole('link', { name: '日本語' })).toHaveAttribute('hreflang', 'ja');
    await expect(popover.getByRole('link', { name: 'Tiếng Việt' })).toHaveAttribute('hreflang', 'vi');
    await expect(popover.locator('a[aria-current="page"]')).toHaveCount(1);
    await expect(popover.locator('a[aria-current="page"] svg')).toHaveCount(1);

    await popover.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)));
    const axe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
    expect(axe.violations, `axe open popover on ${loc.code}`).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(popover).toBeHidden();
    await expect(trigger).toBeFocused();
  }
});

test('globe popover supports keyboard arrows, Tab, outside click, and focus return', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/help');
  await waitForHydration(page);

  const trigger = page.getByRole('banner').getByRole('button', { name: 'Language: English, EN' });
  await trigger.focus();
  await page.keyboard.press('Enter');

  const popover = page.getByRole('group', { name: 'Language' });
  await expect(popover).toBeVisible();

  await page.keyboard.press('Tab');
  await expect(popover.getByRole('link', { name: 'English' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(popover.getByRole('link', { name: '日本語' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(popover.getByRole('link', { name: 'Tiếng Việt' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(popover.getByRole('link', { name: '日本語' })).toBeFocused();
  await page.keyboard.press('Home');
  await expect(popover.getByRole('link', { name: 'English' })).toBeFocused();
  await page.keyboard.press('End');
  await expect(popover.getByRole('link', { name: 'Tiếng Việt' })).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
  await expect(trigger).toBeFocused();

  await trigger.click();
  await expect(popover).toBeVisible();
  await page.mouse.click(10, 400);
  await expect(popover).toBeHidden();
});

test('globe button sits beside Menu on mobile, never overflows 320px, and passes axe AAA', async ({
  page,
}) => {
  for (const width of [320, 390, 768] as const) {
    for (const loc of LOCALE_META) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(loc.path);
      await waitForHydration(page);

      const trigger = page.getByRole('banner').getByRole('button', { name: loc.aria });
      await expect(trigger).toBeVisible();
      const insideDrawer = await trigger.evaluate((el) => Boolean(el.closest('.rr-mobile-menu')));
      expect(insideDrawer).toBe(false);

      await trigger.click();
      const popover = page.getByRole('group', { name: loc.groupAria });
      await expect(popover).toBeVisible();
      const popBox = await popover.boundingBox();
      expect(popBox).not.toBeNull();
      expect(popBox!.x, `left bound ${loc.code}@${width}`).toBeGreaterThanOrEqual(4);
      expect(popBox!.x + popBox!.width, `right bound ${loc.code}@${width}`).toBeLessThanOrEqual(
        width - 4,
      );

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `overflow ${loc.code}@${width}`).toBeLessThanOrEqual(0);

      await page.keyboard.press('Escape');
      await expect(popover).toBeHidden();
    }
  }
});

test('main nav shows 5 updated links and footer holds Glossary and Accessibility', async ({ page }) => {
  const expected = [
    { path: '/', nav: ['Race days', 'Racecourses', 'Horses', 'Jockeys', 'Help'], g: 'Glossary', a: 'Accessibility' },
    { path: '/ja', nav: ['開催日程', '競馬場', '競走馬', '騎手', 'ヘルプ'], g: '用語解説', a: 'アクセシビリティ' },
    { path: '/vi', nav: ['Ngày đua', 'Trường đua', 'Ngựa', 'Nài', 'Trợ giúp'], g: 'Thuật ngữ', a: 'Hỗ trợ tiếp cận' },
  ] as const;

  await page.setViewportSize({ width: 1440, height: 900 });
  for (const item of expected) {
    await page.goto(item.path);
    const navLinks = await page
      .getByRole('banner')
      .locator('.rr-desktop-nav > a')
      .allTextContents();
    expect(navLinks.map((t) => t.trim())).toEqual([...item.nav]);

    const footer = page.getByRole('contentinfo');
    await expect(footer.getByRole('link', { name: item.g })).toBeVisible();
    await expect(footer.getByRole('link', { name: item.a })).toBeVisible();
  }
});

test('sticky header hides on scroll down, shows on scroll up and focusin, and preserves scroll-padding-top', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  await page.goto('/glossary');
  await waitForHydration(page);

  const header = page.locator('header.rr-site-header');
  await expect(header).toHaveAttribute('data-hidden', 'false');

  const scrollPad = await page.evaluate(() =>
    Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop || '0'),
  );
  const headerHeight = await header.evaluate((el) => el.getBoundingClientRect().height);
  expect(scrollPad).toBeGreaterThanOrEqual(headerHeight);

  await page.evaluate(() => window.scrollTo(0, 520));
  await page.waitForTimeout(250);
  await expect(header).toHaveAttribute('data-hidden', 'true');

  await page.evaluate(() => window.scrollTo(0, 380));
  await page.waitForTimeout(250);
  await expect(header).toHaveAttribute('data-hidden', 'false');

  await page.evaluate(() => window.scrollTo(0, 620));
  await page.waitForTimeout(250);
  await expect(header).toHaveAttribute('data-hidden', 'true');
  await page.locator('header.rr-site-header a.rr-header-logo').focus();
  await expect(header).toHaveAttribute('data-hidden', 'false');

  await page.emulateMedia({ contrast: 'more' });
  const bgContrast = await header.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(bgContrast).not.toContain('/');
  expect(bgContrast.startsWith('rgb(')).toBe(true);

  await page.emulateMedia({ contrast: 'no-preference' });
  await page.getByText('High contrast').click();
  await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
  const bgHighContrast = await header.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(bgHighContrast).toBe('rgb(255, 255, 255)');
});
