import { expect, test, type APIRequestContext } from '@playwright/test';
import { Client } from 'pg';

const DB_URL = process.env.DATABASE_URL || 'postgres://royal:royal@127.0.0.1:5434/rr_web';

async function verifyHtmlAnchor(
  request: APIRequestContext,
  urlPath: string,
  cache: Map<string, string>,
) {
  const [rawPath, hash] = urlPath.split('#');
  const targetPath = rawPath || '/';
  let html = cache.get(targetPath);
  if (!html) {
    const res = await request.get(targetPath);
    expect(res.status(), `dead link: ${targetPath}`).toBe(200);
    html = await res.text();
    cache.set(targetPath, html);
  }
  if (hash) {
    expect(html, `missing anchor #${hash} on ${targetPath}`).toContain(`id="${hash}"`);
  }
}

test('all catalog internal links and bidirectional relationships resolve cleanly', async ({ page, request }) => {
  test.setTimeout(120_000);
  const htmlCache = new Map<string, string>();

  const client = new Client(DB_URL);
  await client.connect();
  const raceDayRows = await client.query<{ slug: string }>('SELECT slug FROM race_days');
  const validRaceDaySlugs = new Set(raceDayRows.rows.map((r) => r.slug));
  await client.end();

  const seedPages = [
    '/venues',
    '/venues/tokyo',
    '/venues/nakayama',
    '/venues/belmont-park',
    '/venues/obihiro',
    '/venues/hialeah-park',
    '/horses',
    '/horses/deep-impact',
    '/horses/secretariat',
    '/horses/haru-urara',
    '/jockeys',
    '/jockeys/yutaka-take',
  ];

  const discoveredLinks = new Set<string>();
  for (const seed of seedPages) {
    const res = await page.goto(seed);
    expect(res?.status(), seed).toBe(200);
    const hrefs = await page.locator('main a[href]').evaluateAll((els) =>
      els.map((el) => el.getAttribute('href') ?? '').filter((h) => h.startsWith('/') || h.startsWith('#')),
    );
    for (const href of hrefs) {
      if (href.startsWith('#')) {
        discoveredLinks.add(`${seed}${href}`);
      } else {
        discoveredLinks.add(href);
      }
    }
  }

  expect(discoveredLinks.size).toBeGreaterThan(0);

  for (const link of discoveredLinks) {
    if (link.startsWith('/race-days/')) {
      const slug = link.slice('/race-days/'.length).split(/[?#]/)[0] ?? '';
      expect(validRaceDaySlugs.has(slug), `unknown race_day slug in link: ${link}`).toBe(true);
      continue;
    }
    await verifyHtmlAnchor(request, link, htmlCache);
  }
});

test('bidirectional links connect venues, events, horses, and jockeys', async ({ page }) => {
  await page.goto('/venues/belmont-park');
  await page.locator('.rr-timeline').getByRole('link', { name: /Secretariat/ }).first().click();
  await expect(page).toHaveURL(/\/horses\/secretariat$/);

  await page.getByRole('link', { name: /Ron Turcotte/ }).click();
  await expect(page).toHaveURL(/\/jockeys\/ron-turcotte$/);

  await page.getByRole('link', { name: /Secretariat/ }).first().click();
  await expect(page).toHaveURL(/\/horses\/secretariat$/);

  await page.locator('#horse-events-heading').scrollIntoViewIfNeeded();
  await page.getByRole('link', { name: /Belmont Park/ }).first().click();
  await expect(page).toHaveURL(/\/venues\/belmont-park#year-/);
});
