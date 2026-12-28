import { expect, test, type Page } from '@playwright/test';

const LOCALES = ['', '/ja', '/vi'] as const;
const PAGES = ['', '/glossary', '/accessibility', '/help'] as const;
const SIZES = ['normal', 'large', 'largest'] as const;
const VIEWPORTS = [320, 390, 768, 900, 1024, 1100, 1280, 1440, 1920] as const;

function routePath(localePrefix: string, pagePath: string): string {
  if (!pagePath) return localePrefix || '/';
  return `${localePrefix}${pagePath}`;
}

async function applySizeCookie(page: Page, size: (typeof SIZES)[number]): Promise<void> {
  await page.evaluate((value) => {
    const encoded = encodeURIComponent(`size=${value}&contrast=default&motion=default`);
    document.cookie = `rr_prefs=${encoded}; Path=/; Max-Age=31536000; SameSite=Lax`;
    if (value === 'normal') delete document.documentElement.dataset.size;
    else document.documentElement.dataset.size = value;
  }, size);
}

async function assertHeaderClean(page: Page, label: string): Promise<void> {
  const result = await page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth - window.innerWidth;
    const header = document.querySelector('header');
    const items = Array.from(
      header?.querySelectorAll('a, summary, button') ?? [],
    ).filter((el) => el.checkVisibility());
    const rects = items.map((el) => {
      const r = el.getBoundingClientRect();
      return { text: el.textContent?.trim() ?? '', top: r.top, right: r.right, bottom: r.bottom, left: r.left };
    });

    const overlaps: string[] = [];
    for (let i = 0; i < rects.length; i += 1) {
      const a = rects[i]!;
      for (let j = i + 1; j < rects.length; j += 1) {
        const b = rects[j]!;
        const sep = a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5;
        if (!sep) overlaps.push(`${a.text} <-> ${b.text}`);
      }
    }

    const wrapped = items
      .filter((el) => !el.closest('.rr-mobile-menu') || el.tagName === 'SUMMARY')
      .filter((el) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node) {
          if (node.textContent?.trim()) {
            const range = document.createRange();
            range.selectNodeContents(node);
            if (range.getClientRects().length > 1) return true;
          }
          node = walker.nextNode();
        }
        return false;
      })
      .map((el) => el.textContent?.trim() ?? '');

    return { overflow, overlaps, wrapped };
  });

  expect(result.overflow, `horizontal overflow on ${label}`).toBeLessThanOrEqual(0);
  expect(result.overlaps, `header overlap on ${label}`).toEqual([]);
  expect(result.wrapped, `wrapped menu items on ${label}`).toEqual([]);
}

for (const localePrefix of LOCALES) {
  const localeName = localePrefix.replace('/', '') || 'en';
  for (const size of SIZES) {
    test(`layout matrix ${localeName} ${size}: zero overflow, overlap, or menu wrap`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.goto(routePath(localePrefix, ''));
      await applySizeCookie(page, size);

      for (const pagePath of PAGES) {
        const path = routePath(localePrefix, pagePath);
        await page.goto(path);
        for (const width of VIEWPORTS) {
          await page.setViewportSize({ width, height: 800 });
          await assertHeaderClean(page, `${path} ${size} @${width}px`);
        }
      }
    });
  }
}

test('container query header absorbs 7 nav links and Sign in without overflow or overlap', async ({ page }) => {
  const cases = [
    { path: '/', extras: ['Season', 'Courses', 'Horses'], signIn: 'Sign in' },
    { path: '/ja', extras: ['開催日程', '競馬場', '競走馬'], signIn: 'ログイン' },
    { path: '/vi', extras: ['Mùa giải', 'Trường đua', 'Ngựa'], signIn: 'Đăng nhập' },
  ] as const;

  for (const item of cases) {
    await page.goto(item.path);
    await page.evaluate(({ extras, signIn }) => {
      const nav = document.querySelector('.rr-desktop-nav');
      if (nav) {
        for (const text of extras) {
          const a = document.createElement('a');
          a.href = '#';
          a.textContent = text;
          a.className = 'inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center whitespace-nowrap text-base';
          nav.appendChild(a);
        }
      }
      const lang = document.querySelector('.rr-header-actions');
      if (lang) {
        const btn = document.createElement('a');
        btn.href = '#';
        btn.textContent = signIn;
        btn.className = 'ml-2 inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[6px] border border-ink px-4 text-base whitespace-nowrap';
        lang.appendChild(btn);
      }
    }, item);

    for (const width of [900, 1024, 1100, 1150, 1200, 1280, 1440, 1920] as const) {
      await page.setViewportSize({ width, height: 800 });
      await assertHeaderClean(page, `${item.path} 7-items+signin @${width}px`);
    }
  }
});
