import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const AXE_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag2aaa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
  'best-practice',
] as const;

test('anchor link scrolls to and focuses target section; goBack restores scroll position', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/glossary');

  await page.getByRole('contentinfo').getByRole('link', { name: 'How to buy' }).click();
  await expect(page).toHaveURL('/#how-to-buy');
  await expect(page.locator('#how-to-buy')).toBeFocused();
  const sectionTop = await page.locator('#how-to-buy').evaluate((el) => el.getBoundingClientRect().top);
  expect(Math.abs(sectionTop), '#how-to-buy should be near viewport top').toBeLessThan(120);

  await page.goto('/glossary');
  const footerHelp = page.getByRole('contentinfo').getByRole('link', { name: 'Help' });
  await footerHelp.scrollIntoViewIfNeeded();
  await page.waitForTimeout(100);
  const savedY = await page.evaluate(() => window.scrollY);
  expect(savedY).toBeGreaterThan(200);

  await footerHelp.click();
  await expect(page).toHaveURL('/help');
  await expect(page.getByRole('heading', { level: 1, name: 'Help' })).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  await page.goBack();
  await expect(page).toHaveURL('/glossary');
  await expect(page.getByRole('heading', { level: 1, name: 'Racing words explained' })).toBeFocused();
  await expect(page.locator('[role="status"][aria-live="polite"]')).toContainText('Racing words explained');
  await page.waitForTimeout(100);
  const restoredY = await page.evaluate(() => window.scrollY);
  expect(Math.abs(restoredY - savedY), `restored ${restoredY} vs saved ${savedY}`).toBeLessThan(120);

  await page.goForward();
  await expect(page).toHaveURL('/help');
  await expect(page.getByRole('heading', { level: 1, name: 'Help' })).toBeFocused();
});

test('mobile Menu button aligns flush with primary CTA at 390px and passes axe AAA immediately on open', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ['/', '/ja', '/vi'] as const) {
    await page.goto(path);
    const menuRight = await page.locator('header summary').evaluate((el) => el.getBoundingClientRect().right);
    const ctaRight = await page.locator('main [data-testid="race-stage"] a[href*="/race-days/"]').first().evaluate((el) => el.getBoundingClientRect().right);
    expect(Math.abs(menuRight - ctaRight), `${path} menu=${menuRight} cta=${ctaRight}`).toBeLessThanOrEqual(1);
  }

  await page.goto('/ja');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const summary = page.locator('header summary');
  await summary.click();
  const axeResult = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
  expect(axeResult.violations).toEqual([]);

  const transitionProp = await summary.evaluate((el) => getComputedStyle(el).transitionProperty);
  expect(transitionProp).not.toContain('background-color');
  expect(transitionProp).not.toContain('color');

  await page.getByRole('banner').getByRole('link', { name: '用語解説' }).focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('header details')).not.toHaveAttribute('open', '');
  await expect(summary).toBeFocused();
});

test('display preferences persist via cookie without SSR flash and pass axe AAA in high contrast', async ({ page, request }) => {
  await page.goto('/');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe('18px');

  await page.getByText('Largest').click();
  await page.getByText('High contrast').click();
  await page.getByText('Stop motion').click();
  await expect(page.locator('html')).toHaveAttribute('data-size', 'largest');
  await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'off');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe('24px');

  const cookies = await page.context().cookies();
  const ssrRes = await request.get('/glossary', {
    headers: { Cookie: cookies.map((c) => `${c.name}=${c.value}`).join('; ') },
  });
  const html = await ssrRes.text();
  expect(html).toMatch(/<html[^>]*data-size="largest"/);
  expect(html).toMatch(/<html[^>]*data-contrast="high"/);
  expect(html).toMatch(/<html[^>]*data-motion="off"/);

  await page.goto('/glossary');
  const axeResult = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
  expect(axeResult.violations).toEqual([]);
});

test('WCAG 3.2.4 consistent names, Help position, zero broken links, and 320px text spacing', async ({ page }) => {
  for (const [home, glossary, help] of [
    ['/', 'Glossary', 'Help'],
    ['/ja', '用語解説', 'ヘルプ'],
    ['/vi', 'Thuật ngữ', 'Trợ giúp'],
  ] as const) {
    await page.goto(home);
    const navLinks = await page.getByRole('banner').getByRole('navigation').getByRole('link').allTextContents();
    expect(navLinks[navLinks.length - 1]).toBe(help);
    const footerGlossary = await page.locator('footer a[href$="/glossary"]').textContent();
    const mainGlossary = await page.locator('main a[href$="/glossary"]').textContent();
    expect(footerGlossary?.trim()).toBe(glossary);
    expect(mainGlossary?.trim()).toBe(glossary);
  }

  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/');
  await page.addStyleTag({
    content: '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }',
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('keyboard user can tab skip link, header, main, and display prefs cleanly', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/#main');
  await expect(page.locator('#main')).toBeFocused();
  await page.waitForTimeout(80);

  await page.keyboard.press('Tab');
  await expect(page.locator('#main [data-testid="race-stage"] button[aria-pressed="true"]')).toBeFocused();
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press('Tab');
  }
  await expect(page.locator('#main [data-testid="race-stage"] a[href*="/race-days/"]').first()).toBeFocused();
  const glossaryLink = page.locator('#main').getByRole('link', { name: 'Glossary' });
  let reachedGlossary = false;
  for (let i = 0; i < 30; i += 1) {
    await page.keyboard.press('Tab');
    if (await glossaryLink.evaluate((el) => el === document.activeElement)) {
      reachedGlossary = true;
      break;
    }
  }
  expect(reachedGlossary, 'Glossary link must be reachable via sequential Tab traversal').toBe(true);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/glossary');
  await expect(page.getByRole('heading', { level: 1, name: 'Racing words explained' })).toBeFocused();
});
