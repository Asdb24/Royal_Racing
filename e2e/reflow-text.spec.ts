import { expect, test } from '@playwright/test';

const WCAG_SPACING_CSS =
  '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }';

test('/accessibility does not overflow at 320x256 with largest text and WCAG 1.4.12 spacing', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 256 });
  for (const path of ['/accessibility', '/vi/accessibility', '/ja/accessibility'] as const) {
    await page.goto(path);
    await page.evaluate(() => {
      document.documentElement.dataset.size = 'largest';
    });
    await page.addStyleTag({ content: WCAG_SPACING_CSS });
    await page.waitForTimeout(50);

    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(metrics.scrollWidth, `overflow on ${path}`).toBeLessThanOrEqual(metrics.innerWidth);
  }
});

test('desktop /glossary does not break normal Latin words mid-word', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/glossary');
  const wrappedWords = await page.evaluate(() => {
    const h1 = document.querySelector('main h1');
    if (!h1) return ['missing h1'];
    const text = h1.firstChild;
    if (!text || text.nodeType !== Node.TEXT_NODE || !text.textContent) return ['missing text'];
    const broken: string[] = [];
    const regex = /\S+/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text.textContent)) !== null) {
      const range = document.createRange();
      range.setStart(text, match.index);
      range.setEnd(text, match.index + match[0].length);
      if (range.getClientRects().length > 1) broken.push(match[0]);
    }
    return broken;
  });
  expect(wrappedWords).toEqual([]);
});

test('Japanese pages preserve line-break strict and keep-all/auto-phrase word-break', async ({ page }) => {
  await page.goto('/ja/accessibility');
  const styles = await page.evaluate(() => {
    const html = getComputedStyle(document.documentElement);
    const h1 = getComputedStyle(document.querySelector('main h1')!);
    return {
      lineBreak: html.lineBreak,
      h1WordBreak: h1.wordBreak,
      h1OverflowWrap: h1.overflowWrap,
    };
  });
  expect(styles.lineBreak).toBe('strict');
  expect(['keep-all', 'auto-phrase']).toContain(styles.h1WordBreak);
  expect(styles.h1OverflowWrap).toBe('anywhere');
});
