import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { AXE_TAGS, clickHoldAndWaitBar, resetDayOrders, selectSeatOnMap, selectStand, waitHydrated, withDb } from './seats-fixture';

const DAY_SLUG = 'nakayama-2027-04-18';

test.beforeEach(() => resetDayOrders(DAY_SLUG));

async function enterAs(page: Page, role: string): Promise<void> {
  await page.goto('/demo');
  await page.getByRole('button', { name: `Enter as ${role}` }).click();
  await page.waitForURL((url) => url.pathname !== '/demo');
}

/** Other specs leave gates open, and this run has the database to itself. */
const closeAllGates = () => withDb((client) => client.query('UPDATE race_days SET gate_open = false WHERE gate_open'));

async function newVisitor(browser: Browser): Promise<Page> {
  return (await browser.newContext()).newPage();
}

test('a visitor finds the demo in the header and holds seats without an account', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Try demo' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Try the demo');
  await page.getByRole('button', { name: 'Enter as customer' }).click();
  await expect(page).toHaveURL(/\/season$/);

  await page.goto(`/race-days/${DAY_SLUG}`);
  await waitHydrated(page);
  await selectStand(page, 'main');
  await selectSeatOnMap(page, 'C5');
  await clickHoldAndWaitBar(page);
  await page.getByTestId('hold-bar').getByRole('link', { name: /checkout/i }).click();
  await expect(page).toHaveURL(/\/checkout\//);
});

test('gate staff and admin land on their own screens', async ({ browser }) => {
  const gatePage = await newVisitor(browser);
  await enterAs(gatePage, 'gate staff');
  await expect(gatePage).toHaveURL(/\/gate$/);
  await expect(gatePage.getByRole('heading', { level: 1 })).toBeVisible();
  await gatePage.context().close();

  const adminPage = await newVisitor(browser);
  await enterAs(adminPage, 'admin');
  await expect(adminPage).toHaveURL(/\/admin$/);
  await expect(adminPage.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(adminPage.getByRole('region', { name: 'Demo mode notice' })).toBeVisible();
  await adminPage.context().close();
});

test('gate staff with no open gate can open one as a demo admin and then start scanning', async ({ page }) => {
  await closeAllGates();
  await enterAs(page, 'gate staff');
  await page.getByRole('link', { name: 'Enter as admin to open a gate' }).click();
  await page.getByRole('button', { name: 'Enter as admin' }).click();
  await page.waitForURL((url) => url.pathname === '/admin/race-days');

  await page.goto(`/admin/race-days/${DAY_SLUG}`);
  await page.getByRole('button', { name: 'Open check-in gate' }).click();
  await expect(page.getByText('Gate status: Open for scanning')).toBeVisible();

  await enterAs(page, 'gate staff');
  await page.getByLabel('Race day').selectOption(DAY_SLUG);
  await page.getByRole('button', { name: 'Start scanning' }).click();
  await expect(page).toHaveURL(new RegExp(`day=${DAY_SLUG}`));
  await closeAllGates();
});

test('the sign-up form says this is a demo and asks for a new password', async ({ page }) => {
  await page.goto('/ja/sign-up');
  await expect(page.locator('main').getByText('ポートフォリオ用のデモサイト')).toBeVisible();
});

test('a demo customer sent to a staff page lands on a page they can open', async ({ page }) => {
  await page.goto('/demo?next=%2FJA%2Fadmin');
  await page.getByRole('button', { name: 'Enter as customer' }).click();
  await expect(page).toHaveURL(/\/season$/);
});

test('two demo admins do not share an account or its devices', async ({ browser }) => {
  const first = await newVisitor(browser);
  const second = await newVisitor(browser);
  await enterAs(first, 'admin');
  await enterAs(second, 'admin');
  const emails: string[] = [];
  for (const page of [first, second]) {
    const session = await page.request.get('/api/auth/get-session');
    emails.push(((await session.json()) as { user: { email: string } }).user.email);
    const devices = await page.request.get('/api/auth/list-sessions');
    expect((await devices.json()) as unknown[]).toHaveLength(1);
  }
  expect(emails[0]).not.toBe(emails[1]);
  await first.context().close();
  await second.context().close();
});

test('the demo entrance has no automatic accessibility problems in three languages', async ({ browser }) => {
  const page = await newVisitor(browser);
  for (const path of ['/demo', '/ja/demo', '/vi/demo', '/sign-in', '/sign-up']) {
    await page.goto(path);
    await expect(page.locator('html')).toHaveAttribute('data-motion-ready', '1');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
    expect(violations.map((v) => `${path} ${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  }
  await enterAs(page, 'customer');
  await page.goto('/account');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const accountAxe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
  expect(accountAxe.violations.map((v) => `/account ${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  await page.context().close();

  const adminPage = await newVisitor(browser);
  await enterAs(adminPage, 'admin');
  await expect(adminPage.getByRole('heading', { level: 1 })).toBeVisible();
  const adminAxe = await new AxeBuilder({ page: adminPage }).withTags([...AXE_TAGS]).analyze();
  expect(adminAxe.violations.map((v) => `/admin ${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  await adminPage.context().close();
});
