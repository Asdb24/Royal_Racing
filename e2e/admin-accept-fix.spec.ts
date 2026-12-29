import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { ADMIN_DB_URL, grantAdminCli, randomAccount, signUpVerifyAndSignIn } from './admin-helpers';

const AXE_TAGS = [
  'wcag2a', 'wcag2aa', 'wcag2aaa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice',
] as const;

const VI_DIACRITIC_RE =
  /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i;

const EN_ERROR_LEAK_RE =
  /\b(Missing required|Expected \d+ columns|Import aborted|File is empty|Duplicate column|Unknown column|Invalid CSV|Too small|TRANSITION_BLOCKED|line \d)\b/i;

const SHOT_DIR = process.env.ADMIN_SCREENSHOT_DIR || '';
const RACE_HEADER = 'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,local_grade,surface,distance_m,obstacle,start_local,source_url';
const VENUE_HEADER = 'slug,name_en,name_ja,country,region,timezone,lat,lng,surface,direction,discipline,organiser,status,circumference_m,source_url';

test.describe.configure({ timeout: 240_000 });

test.beforeAll(() => {
  if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true });
});

async function withDb<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: ADMIN_DB_URL, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function saveShot(page: Page, name: string) {
  if (!SHOT_DIR) return;
  await page.screenshot({ path: path.join(SHOT_DIR, name), fullPage: true });
}

async function assertNoLangLeak(loc: 'en' | 'ja' | 'vi', text: string, ctx: string) {
  expect(text.trim().length, `${ctx} non-empty`).toBeGreaterThan(0);
  if (loc === 'en' || loc === 'ja') {
    expect(text, `${ctx} no Vietnamese diacritics`).not.toMatch(VI_DIACRITIC_RE);
  }
  if (loc === 'vi' || loc === 'ja') {
    expect(text, `${ctx} no English error prose`).not.toMatch(EN_ERROR_LEAK_RE);
  }
}

async function checkImportErrorsForLocale(page: Page, loc: 'en' | 'ja' | 'vi') {
  const prefix = loc === 'en' ? '' : `/${loc}`;
  await page.goto(`${prefix}/admin/import`);
  const samples: Array<{ name: string; dataset: string; season: string; csv: string }> = [
    { name: 'missing.csv', dataset: 'venues', season: '2029', csv: 'slug,name_en\ntokyo,Tokyo\n' },
    { name: 'cols.csv', dataset: 'venues', season: '2029', csv: `${VENUE_HEADER}\ntokyo,Tokyo\n` },
    { name: 'bad-zod.csv', dataset: 'venues', season: '2029', csv: `${VENUE_HEADER}\ntokyo,Tokyo,,JP,Tokyo,Asia/Tokyo,35.66,139.48,turf,left,gallop,JRA,active,-5,https://example.com\n` },
    { name: 'zero-rows.csv', dataset: 'venues', season: '2029', csv: `${VENUE_HEADER}\n` },
    { name: 'season-mismatch.csv', dataset: 'jra-graded', season: '2029', csv: `${RACE_HEADER}\nderby,Derby,,tokyo,2027-05-30,confirmed,G1,,,turf,2400,false,15:40,https://example.com\n` },
    { name: 'xss.csv', dataset: 'venues', season: '2029', csv: `${VENUE_HEADER}\nxs1,Safe,,JP,Tokyo,Asia/Tokyo,35.66,139.48,turf,left,gallop,JRA,active,2083,<script>alert(1)</script>\n` },
  ];
  for (const s of samples) {
    await page.locator('#import-dataset').selectOption(s.dataset);
    await page.locator('#import-season').fill(s.season);
    await page.locator('#import-file').setInputFiles({ name: s.name, mimeType: 'text/csv', buffer: Buffer.from(s.csv, 'utf8') });
    await page.locator('main form button[type="submit"]').first().click();
    // The browser clears the chosen file when the answer arrives. The errors of the last file stay until then.
    await expect(page.locator('#import-file')).toHaveValue('');
    const errBox = page.locator('#import-errors-heading').locator('..');
    await expect(errBox).toBeVisible();
    await expect(page.locator('#import-dataset')).toHaveValue(s.dataset);
    await expect(page.locator('#import-preview-heading').locator('..')).not.toContainText('jra-graded');
    await assertNoLangLeak(loc, (await errBox.textContent()) ?? '', `${loc} import ${s.name}`);
  }
  await saveShot(page, `${loc}-1440-admin-import-error.png`);
}

async function checkVenueTransitionAndCopy(page: Page, venueSlug: string) {
  for (const loc of ['en', 'ja', 'vi'] as const) {
    const prefix = loc === 'en' ? '' : `/${loc}`;
    await page.goto(`${prefix}/admin/venues/${venueSlug}`);
    await expect(page.locator('main')).not.toContainText(/Current version:|Phiên bản hiện tại:|現在の版:/);
    await page.locator('#venue-status').selectOption('closed');
    await page.locator('main form button[type="submit"]').first().click();
    const alert = page.locator('main [role="alert"]').filter({ hasText: /\S/ }).first();
    await expect(alert).toBeVisible();
    const alertText = (await alert.textContent()) ?? '';
    await assertNoLangLeak(loc, alertText, `${loc} venue transition`);
    expect(alertText).not.toMatch(/dòng 1|line 1|venues\.csv|1行目/i);
  }

  await page.goto('/admin/venues/new');
  await expect(page.locator('main')).not.toContainText(/\bSlug\b|\bIANA\b/);
  await expect(page.locator('#venue-timezone')).toHaveAttribute('list', 'venue-timezone-list');
  expect(await page.locator('#venue-timezone-list option').count()).toBeGreaterThan(10);

  await page.goto('/admin/import');
  const optionTexts = await page.locator('#import-dataset option').allTextContents();
  expect(optionTexts.join(' ')).not.toContain('jra-graded');
  const visibleText = await page.evaluate(() => {
    const clone = document.querySelector('main')?.cloneNode(true) as HTMLElement | null;
    if (!clone) return '';
    for (const el of clone.querySelectorAll('option, script, style')) el.remove();
    return clone.textContent ?? '';
  });
  expect(visibleText).not.toContain('jra-graded');
}

async function checkDesktopAndMobileNav(page: Page, browser: import('@playwright/test').Browser) {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const loc of ['en', 'ja', 'vi'] as const) {
    const prefix = loc === 'en' ? '' : `/${loc}`;
    await page.goto(`${prefix}/admin/venues`);
    const navStats = await page.evaluate(() => {
      const nav = document.querySelector('.rr-admin-nav-desktop');
      if (!nav) return { visible: false, tops: [], groupLabels: [] };
      const links = [...nav.querySelectorAll('a')];
      const lists = [...nav.querySelectorAll('ul')];
      const groupLabels = lists.map((ul) => {
        const id = ul.getAttribute('aria-labelledby');
        return id ? document.getElementById(id)?.textContent?.trim() ?? '' : '';
      });
      return {
        visible: getComputedStyle(nav).display !== 'none',
        tops: links.map((a) => Math.round(a.getBoundingClientRect().top)),
        groupLabels,
      };
    });
    expect(navStats.visible, `${loc} desktop nav visible`).toBe(true);
    expect(navStats.groupLabels.filter(Boolean)).toHaveLength(3);
    const minTop = Math.min(...navStats.tops);
    const maxTop = Math.max(...navStats.tops);
    expect(maxTop - minTop, `${loc} desktop nav single row (tops: ${navStats.tops.join(',')})`).toBeLessThanOrEqual(2);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  for (const loc of ['en', 'ja', 'vi'] as const) {
    const prefix = loc === 'en' ? '' : `/${loc}`;
    await page.goto(`${prefix}/admin/venues`);
    const details = page.locator('details.rr-admin-nav-mobile');
    const summary = details.locator('> summary');
    await expect(summary).toBeVisible();
    await expect(details).not.toHaveAttribute('open');
    await summary.click();
    await expect(details).toHaveAttribute('open', '');
    await saveShot(page, `${loc}-390-admin-nav-open.png`);
    await page.keyboard.press('Escape');
    await expect(details).not.toHaveAttribute('open');
    await expect(summary).toBeFocused();
    await summary.click();
    await details.locator('a[href*="/admin/horses"]').click();
    await expect(page).toHaveURL(/\/admin\/horses/);
    await expect(details).not.toHaveAttribute('open');
  }

  const noJsCtx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  try {
    await noJsCtx.addCookies(await page.context().cookies());
    const noJsPage = await noJsCtx.newPage();
    await noJsPage.goto('/admin/venues');
    const d = noJsPage.locator('details.rr-admin-nav-mobile');
    await d.locator('> summary').click();
    await expect(d).toHaveAttribute('open', '');
    await d.locator('a[href*="/admin/jockeys"]').click();
    await expect(noJsPage).toHaveURL(/\/admin\/jockeys/);
    await expect(d).not.toHaveAttribute('open');
  } finally {
    await noJsCtx.close();
  }
}

async function captureAndAxePages(page: Page, venueSlug: string) {
  const routes = [
    { path: '/admin/venues', shot: 'admin-venues' },
    { path: '/admin/venues/new', shot: 'admin-venues-new' },
    { path: `/admin/venues/${venueSlug}`, shot: 'admin-venue-edit' },
    { path: '/admin/horses', shot: 'admin-horses' },
    { path: '/admin/jockeys', shot: 'admin-jockeys' },
    { path: '/admin/import', shot: 'admin-import' },
  ];
  for (const loc of ['en', 'ja', 'vi'] as const) {
    const prefix = loc === 'en' ? '' : `/${loc}`;
    for (const width of [390, 1440] as const) {
      await page.setViewportSize({ width, height: 900 });
      for (const r of routes) {
        await page.goto(`${prefix}${r.path}`);
        const axe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
        expect(axe.violations, `axe AAA ${prefix}${r.path} @${width}`).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await saveShot(page, `${loc}-${width}-${r.shot}.png`);
      }
    }
  }
}

test('accept fixes: localized errors, grouped nav, clear copy, Edit labels, XSS safety, and 3-locale screenshots', async ({
  page,
  browser,
}) => {
  const dialogs: string[] = [];
  page.on('dialog', (d) => { dialogs.push(d.message()); void d.dismiss(); });

  const admin = randomAccount('afix');
  const tag = Date.now().toString(36);
  const vSlug = `afix-v-${tag}`;
  try {
    await signUpVerifyAndSignIn(page, admin);
    grantAdminCli(admin.email);
    await withDb(async (c) => {
      const [v] = (await c.query<{ id: number }>(
        `INSERT INTO venues (slug, name_en, name_ja, country, region, timezone, lat, lng, surface, direction, disciplines, organiser, status, source_url)
         VALUES ($1, 'Accept Test Venue', 'テスト競馬場', 'JP', 'Tokyo', 'Asia/Tokyo', 35.66, 139.48, ARRAY['turf']::venue_surface[], 'left', ARRAY['gallop']::discipline[], 'JRA', 'active', 'https://example.com')
         RETURNING id`,
        [vSlug],
      )).rows;
      await c.query(
        `INSERT INTO race_days (slug, venue_id, on_date, first_race_at, status, date_status)
         VALUES ($1, $2, '2029-05-30', '2029-05-30T06:00:00Z', 'on_sale', 'confirmed')`,
        [`${vSlug}-2029-05-30`, v!.id],
      );
    });

    await checkVenueTransitionAndCopy(page, vSlug);
    for (const loc of ['en', 'ja', 'vi'] as const) {
      await checkImportErrorsForLocale(page, loc);
    }
    await page.goto('/admin/venues?q=Accept');
    const enEditLink = page.locator(`main a[href$="/admin/venues/${vSlug}"]`).first();
    expect(await enEditLink.getAttribute('aria-label')).toBe('Edit Accept Test Venue');
    await page.goto('/ja/admin/venues?q=Accept');
    const jaEditLink = page.locator(`main a[href$="/admin/venues/${vSlug}"]`).first();
    expect(await jaEditLink.getAttribute('aria-label')).toBe('編集: テスト競馬場');
    await page.goto('/vi/admin/venues?q=Accept');
    const viEditLink = page.locator(`main a[href$="/admin/venues/${vSlug}"]`).first();
    expect(await viEditLink.getAttribute('aria-label')).toBe('Sửa Accept Test Venue');

    await checkDesktopAndMobileNav(page, browser);
    await captureAndAxePages(page, vSlug);
    expect(dialogs, 'no JS alert dialogs from XSS payload').toEqual([]);
  } finally {
    await withDb(async (c) => {
      // An import in another spec gives every racecourse stands, this one included.
      const mine = '(SELECT id FROM venues WHERE slug = $1)';
      await c.query(`DELETE FROM race_day_stands WHERE race_day_id IN (SELECT id FROM race_days WHERE venue_id = ${mine})`, [vSlug]);
      await c.query(`DELETE FROM race_days WHERE venue_id = ${mine}`, [vSlug]);
      await c.query(`DELETE FROM seats WHERE stand_id IN (SELECT id FROM stands WHERE venue_id = ${mine})`, [vSlug]);
      await c.query(`DELETE FROM stands WHERE venue_id = ${mine}`, [vSlug]);
      await c.query('DELETE FROM venues WHERE slug = $1', [vSlug]);
    });
  }
});
