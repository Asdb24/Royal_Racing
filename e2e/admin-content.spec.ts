import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { ADMIN_DB_URL, grantAdminCli, randomAccount, signUpVerifyAndSignIn } from './admin-helpers';
import { expectReadableAndTappable } from './support/admin-page-checks';

test.describe.configure({ timeout: 180_000 });

async function withDb<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: ADMIN_DB_URL, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function cleanupTestEntities(tag: string) {
  await withDb(async (c) => {
    await c.query(`DELETE FROM races WHERE season = 2029 AND series_id IN (SELECT id FROM race_series WHERE slug LIKE $1)`, [`e2e-${tag}-%`]);
    await c.query(
      `DELETE FROM race_days rd WHERE rd.slug = 'tokyo-2029-05-27' AND NOT EXISTS (SELECT 1 FROM races r WHERE r.race_day_id = rd.id)`,
    );
    await c.query(`DELETE FROM race_series WHERE slug LIKE $1`, [`e2e-${tag}-%`]);
    await c.query(`DELETE FROM venue_events WHERE title_en LIKE $1`, [`%${tag}%`]);
    await c.query(`DELETE FROM horses WHERE slug LIKE $1`, [`e2e-horse-${tag}%`]);
    await c.query(`DELETE FROM jockeys WHERE slug LIKE $1`, [`e2e-jockey-${tag}%`]);
    await c.query(`DELETE FROM seats WHERE stand_id IN (SELECT id FROM stands WHERE venue_id IN (SELECT id FROM venues WHERE slug LIKE $1))`, [`e2e-venue-${tag}%`]);
    await c.query(`DELETE FROM stands WHERE venue_id IN (SELECT id FROM venues WHERE slug LIKE $1)`, [`e2e-venue-${tag}%`]);
    await c.query(`DELETE FROM venues WHERE slug LIKE $1`, [`e2e-venue-${tag}%`]);
    await c.query(`DELETE FROM import_previews WHERE original_filename LIKE $1`, [`%${tag}%`]);
    await c.query(`DELETE FROM outbox WHERE dedupe_key LIKE $1`, [`e2e-rec-${tag}-%`]);
    await c.query(`DELETE FROM refunds WHERE key LIKE $1`, [`e2e-rec-${tag}-%`]);
  });
}

async function verifyVenueEventAndConflict(page: Page, browser: import('@playwright/test').Browser, vSlug: string, tag: string) {
  await page.goto(`/admin/venues/${vSlug}`);
  await expect(page.getByRole('button', { name: /delete/i })).toHaveCount(0);
  await page.goto(`/admin/venues/${vSlug}/events/new`);
  await page.locator('#event-year').fill('1988');
  await page.locator('#event-on_date').fill('1988-05-01');
  await page.locator('#event-title_en').fill(`Opening ${tag}`);
  await page.locator('#event-title_ja').fill(`開場 ${tag}`);
  await page.locator('#event-title_vi').fill(`Khai truong ${tag}`);
  await page.locator('#event-summary_en').fill('Summary EN');
  await page.locator('#event-summary_ja').fill('要約');
  await page.locator('#event-summary_vi').fill('Tom tat');
  await page.locator('#event-body_en').fill('Body EN');
  await page.locator('#event-body_ja').fill('本文');
  await page.locator('#event-body_vi').fill('Noi dung');
  await page.locator('#event-source_url').fill('https://user:pass@bad.example.com');
  await page.locator('main form button[type="submit"]').click();
  await expect(page.locator('main [role="alert"]')).toBeVisible();
  await page.locator('#event-source_url').fill('https://japanracing.jp/event');
  await page.locator('main form button[type="submit"]').click();
  await expect(page.locator('main [role="status"]')).toContainText(/Added historical event/i);

  const ctx2 = await browser.newContext();
  try {
    const page2 = await ctx2.newPage();
    await ctx2.addCookies(await page.context().cookies());
    await page.goto(`/admin/venues/${vSlug}`);
    await page2.goto(`/admin/venues/${vSlug}`);
    await page.locator('#venue-region').fill('Fuchu');
    await page.locator('main form button[type="submit"]').click();
    await expect(page.locator('main [role="status"]')).toContainText(/Saved venue/i);

    await page2.locator('#venue-region').fill('My Unsaved Text');
    await page2.locator('main form button[type="submit"]').click();
    await expect(page2.locator('#stale-conflict-heading')).toBeVisible();
    await expect(page2.locator('main')).toContainText('Fuchu');
    await expect(page2.locator('#venue-region')).toHaveValue('My Unsaved Text');
  } finally {
    await ctx2.close();
  }
}

async function verifyContentCrudAndPublicCache(page: Page, browser: import('@playwright/test').Browser, tag: string) {
  const vSlug = `e2e-venue-${tag}`;
  const hSlug = `e2e-horse-${tag}`;
  const jSlug = `e2e-jockey-${tag}`;

  await page.goto('/admin/venues/new');
  await page.locator('#venue-slug').fill(vSlug);
  await page.locator('#venue-name_en').fill(`E2E Venue ${tag}`);
  await page.locator('#venue-region').fill('Tokyo');
  await page.locator('#venue-timezone').fill('Asia/Tokyo');
  await page.locator('#venue-lat').fill('35.66');
  await page.locator('#venue-lng').fill('139.48');
  await page.locator('#venue-source_url').fill('https://japanracing.jp/e2e');
  await page.locator('main form button[type="submit"]').click();
  await expect(page.locator('main [role="status"]')).toContainText(/Added venue/i);

  await page.goto(`/venues/${vSlug}`);
  await expect(page.locator('main')).toContainText(`E2E Venue ${tag}`);

  await verifyVenueEventAndConflict(page, browser, vSlug, tag);

  await page.goto('/admin/horses/new');
  await page.locator('#horse-slug').fill(hSlug);
  await page.locator('#horse-name').fill(`E2E Horse ${tag}`);
  await page.locator('#horse-foaled_year').fill('2021');
  await page.locator('#horse-starts').fill('10');
  await page.locator('#horse-wins').fill('5');
  await page.locator('#horse-record_as_of').fill('2026-12-01');
  await page.locator('#horse-source_url').fill('https://japanracing.jp/horse');
  await page.locator('main form button[type="submit"]').click();
  await expect(page.locator('main [role="status"]')).toContainText(/Added horse/i);
  await page.goto(`/horses/${hSlug}`);
  await expect(page.locator('main')).toContainText(`E2E Horse ${tag}`);

  await page.goto('/admin/jockeys/new');
  await page.locator('#jockey-slug').fill(jSlug);
  await page.locator('#jockey-name').fill(`E2E Jockey ${tag}`);
  await page.locator('#jockey-note_en').fill('Note EN');
  await page.locator('#jockey-note_ja').fill('メモ');
  await page.locator('#jockey-note_vi').fill('Ghi chu');
  await page.locator('#jockey-source_url').fill('https://japanracing.jp/jockey');
  await page.locator('main form button[type="submit"]').click();
  await expect(page.locator('main [role="status"]')).toContainText(/Added jockey/i);
  await page.goto(`/admin/jockeys/${jSlug}`);
  await expect(page.getByRole('button', { name: /delete/i })).toHaveCount(0);
  await page.locator('#jockey-note_en').fill('Updated Note EN');
  await page.locator('main form button[type="submit"]').click();
  await expect(page.locator('main [role="status"]')).toContainText(/Saved jockey/i);
  await page.goto(`/jockeys/${jSlug}`);
  await expect(page.locator('main')).toContainText(`E2E Jockey ${tag}`);
}

/** Imports the season again after staff set the day by hand: the preview says so, and the import leaves the day alone. */
async function verifyImportKeepsAdminSchedule(page: Page, tag: string, seasonCsv: string) {
  const day = 'tokyo-2029-05-27';
  await withDb((c) => c.query(`UPDATE race_days SET date_status = 'tentative', edited_by_admin_at = now() WHERE slug = $1`, [day]));
  for (const prefix of ['/ja', '/vi', '']) {
    await page.goto(`${prefix}/admin/import`);
    await page.locator('#import-dataset').selectOption('jra-graded');
    await page.locator('#import-season').fill('2029');
    await page.locator('#import-file').setInputFiles({
      name: `again-${tag}.csv`, mimeType: 'text/csv', buffer: Buffer.from(seasonCsv.replace(',2400,', ',2500,'), 'utf8'),
    });
    await page.locator('main form button[type="submit"]').first().click();
    const kept = page.locator('section[aria-labelledby="import-kept-days-heading"]');
    await expect(kept).toContainText(day);
    await expectReadableAndTappable(page, `${prefix}/admin/import with a kept race day`);
  }
  await page.getByRole('button', { name: /Commit import/i }).click();
  await expect(page.locator('main [role="status"]')).toContainText(/Import completed/i);
  const { rows } = await withDb((c) => c.query<{ date_status: string }>(`SELECT date_status FROM race_days WHERE slug = $1`, [day]));
  expect(rows).toEqual([{ date_status: 'tentative' }]);
}

test('admin content CRUD, cache refresh, stale conflict, CSV season import, and JS-disabled flow', async ({
  page,
  browser,
}) => {
  const tag = Date.now().toString(36);
  const admin = randomAccount('cnt');
  try {
    await signUpVerifyAndSignIn(page, admin);
    grantAdminCli(admin.email);

    await verifyContentCrudAndPublicCache(page, browser, tag);

    // Download sample template.
    const tplRes = await page.request.get('/api/admin/import/template?type=jra-graded');
    expect(tplRes.status()).toBe(200);
    expect(tplRes.headers()['content-type']).toContain('text/csv');

    // Invalid CSV shows line/column/fix and NO commit button.
    await page.goto('/admin/import');
    const badCsv = 'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,local_grade,surface,distance_m,obstacle,start_local,source_url\n'
      + `e2e-${tag}-bad,Bad Race,,tokyo,2029-99-99,confirmed,G1,,,turf,2400,false,15:40,https://japanracing.jp/\n`;
    await page.locator('#import-dataset').selectOption('jra-graded');
    await page.locator('#import-season').fill('2029');
    await page.locator('#import-file').setInputFiles({
      name: `bad-${tag}.csv`, mimeType: 'text/csv', buffer: Buffer.from(badCsv, 'utf8'),
    });
    await page.locator('main form button[type="submit"]').first().click();
    await expect(page.locator('#import-errors-heading')).toBeVisible();
    await expect(page.getByRole('button', { name: /Commit import/i })).toHaveCount(0);

    // Valid new season CSV (2029) -> preview -> commit -> visible on /season immediately.
    const goodCsv = 'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,local_grade,surface,distance_m,obstacle,start_local,source_url\n'
      + `e2e-${tag}-derby,E2E Derby 2029,テストダービー,tokyo,2029-05-27,confirmed,G1,,,turf,2400,false,15:40,https://japanracing.jp/\n`;
    await page.locator('#import-file').setInputFiles({
      name: `good-${tag}.csv`, mimeType: 'text/csv', buffer: Buffer.from(goodCsv, 'utf8'),
    });
    await page.locator('main form button[type="submit"]').first().click();
    await expect(page.getByRole('button', { name: /Commit import/i })).toBeVisible();
    await page.getByRole('button', { name: /Commit import/i }).click();
    await expect(page.locator('main [role="status"]')).toContainText(/Import completed/i);

    await page.goto('/season?season=2029');
    await expect(page.locator('main')).toContainText(`E2E Derby 2029`);
    await verifyImportKeepsAdminSchedule(page, tag, goodCsv);

    // JavaScript-disabled verification for editing horse & recovery pagination.
    const noJsCtx = await browser.newContext({ javaScriptEnabled: false });
    try {
      await noJsCtx.addCookies(await page.context().cookies());
      const noJsPage = await noJsCtx.newPage();
      await noJsPage.goto(`/admin/horses/e2e-horse-${tag}`);
      await noJsPage.locator('#horse-wins').fill('6');
      await noJsPage.locator('main form button[type="submit"]').click();
      await expect(noJsPage.locator('main [role="status"]')).toContainText(/Saved horse/i);
    } finally {
      await noJsCtx.close();
    }
  } finally {
    await cleanupTestEntities(tag);
  }
});

test('recovery page paginates in DB with plain-language copy and collapsible technical details', async ({
  page,
  browser,
}) => {
  const tag = Date.now().toString(36);
  const admin = randomAccount('rec');
  try {
    await signUpVerifyAndSignIn(page, admin);
    grantAdminCli(admin.email);
    await withDb(async (c) => {
      // The newest come first, so old ones leave the first page to the job another spec retries.
      const vals: string[] = [];
      for (let i = 1; i <= 23; i++) {
        vals.push(`('order_paid_mail', '{"orderId": 1}'::jsonb, 'e2e-rec-${tag}-${i}', 8, 'RAW_SMTP_ERROR_CODE_${i}', now() - interval '1 year')`);
      }
      await c.query(`INSERT INTO outbox (kind, payload, dedupe_key, attempts, last_error, created_at) VALUES ${vals.join(',')}`);
    });

    await page.goto('/admin/recovery');
    await expect(page.locator('main')).toContainText(/Stopped background jobs/i);
    await expect(page.locator('main')).toContainText(/order confirmation email stopped/i);
    // Technical raw error is hidden inside <details> by default.
    const detail = page.locator('main details:not(.rr-admin-nav-mobile)').first();
    await expect(detail).not.toHaveAttribute('open');
    await detail.locator('summary').click();
    await expect(detail).toHaveAttribute('open', '');
    // Pagination link to page 2 works.
    await page.locator('section[aria-labelledby="dead-jobs-heading"]').getByRole('link', { name: /^Next$/i }).click();
    await expect(page).toHaveURL(/jobPage=2/);

    const noJs = await browser.newContext({ javaScriptEnabled: false });
    try {
      await noJs.addCookies(await page.context().cookies());
      const plain = await noJs.newPage();
      await plain.goto('/admin/recovery');
      const jobs = plain.locator('section[aria-labelledby="dead-jobs-heading"]');
      const firstPage = await jobs.locator('input[name="jobId"]').evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value));
      await jobs.getByRole('link', { name: /^Next$/i }).click();
      await expect(plain).toHaveURL(/jobPage=2/);
      const secondPage = await jobs.locator('input[name="jobId"]').evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value));
      expect(secondPage.length).toBeGreaterThan(0);
      expect(secondPage.filter((id) => firstPage.includes(id))).toEqual([]);
    } finally {
      await noJs.close();
    }
  } finally {
    await cleanupTestEntities(tag);
  }
});
