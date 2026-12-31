import { expect, test, type Page } from '@playwright/test';
import { encodeQR } from 'qr';
import { randomAccount, retireSeededDays, seedOpsFixtureForEmail, signUpVerifyAndSignIn, withOpsDb } from './ops-fixtures';

test.describe.configure({ timeout: 120_000 });
test.afterEach(retireSeededDays);

/** Gives the page a camera that looks at one QR code, or at a blank card until `showCode` is called. */
async function pointCameraAt(page: Page, text: string, blankFirst = false): Promise<void> {
  await page.evaluate(({ modules, blank }) => {
    document.documentElement.toggleAttribute('data-blank-card', blank);
    const scale = 10;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = modules.length * scale;
    const ctx = canvas.getContext('2d')!;
    const draw = () => {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (document.documentElement.hasAttribute('data-blank-card')) return;
      ctx.fillStyle = '#000';
      modules.forEach((row, y) => row.forEach((dark, x) => { if (dark) ctx.fillRect(x * scale, y * scale, scale, scale); }));
    };
    draw();
    setInterval(draw, 50);
    navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(20);
  }, { modules: encodeQR(text, 'raw', { border: 4 }), blank: blankFirst });
}

async function showCode(page: Page): Promise<void> {
  await page.evaluate(() => document.documentElement.removeAttribute('data-blank-card'));
}

/** Signs a gate user in on the scanning screen of a day with one valid ticket. */
async function openGate(page: Page, tag: string) {
  const buyer = randomAccount(`${tag}buy`);
  const gateUser = randomAccount(`${tag}gate`);
  await signUpVerifyAndSignIn(page, buyer);
  const fx = await seedOpsFixtureForEmail(buyer.email, `g${tag}`);
  await page.context().clearCookies();
  await signUpVerifyAndSignIn(page, gateUser);
  await withOpsDb((c) => c.query(`UPDATE users SET role = 'gate' WHERE email = $1`, [gateUser.email]));
  await page.goto(`/gate?day=${fx.raceDaySlug}&gate=Gate+A`);
  return fx;
}

test('the next ticket gets its own scan after one that got no answer', async ({ page }) => {
  const fx = await openGate(page, 'cam');

  const scans: Array<{ code: string; scanId: string }> = [];
  await page.route('**/api/gate/check-in', async (route) => {
    const body = new URLSearchParams(route.request().postData() ?? '');
    scans.push({ code: body.get('code')!, scanId: body.get('scanId')! });
    if (scans.length === 1) await route.abort('connectionreset');
    else await route.continue();
  });

  const camera = page.locator('main button', { hasText: /Start camera/i });
  await expect(camera).toBeEnabled({ timeout: 15_000 });
  // The first ticket is typed, so its code is still in the box when the camera reads the next one.
  await page.locator('#gate-ticket-code').fill('FIRST-TICKET');
  await page.keyboard.press('Enter');
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toContainText('Not recorded');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.locator('#gate-ticket-code')).toHaveValue('FIRST-TICKET');

  await pointCameraAt(page, fx.validQr);
  await camera.click();
  await expect(dialog).toContainText('Admit guest', { timeout: 20_000 });
  expect(scans).toHaveLength(2);
  expect(scans[1]!.code).toBe(fx.validQr);
  expect(scans[1]!.scanId).not.toBe(scans[0]!.scanId);
});

test('turning vibration off while the camera runs counts for the very next scan', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.vibrate = () => { document.documentElement.setAttribute('data-vibrated', ''); return true; };
  });
  const fx = await openGate(page, 'vib');
  const camera = page.locator('main button', { hasText: /Start camera/i });
  await expect(camera).toBeEnabled({ timeout: 15_000 });
  const vibration = page.getByRole('button', { name: /^Vibrate/ });
  if ((await vibration.getAttribute('aria-pressed')) === 'false') await vibration.click();

  await pointCameraAt(page, fx.validQr, true);
  await camera.click();
  await expect(page.getByRole('button', { name: /Stop camera/i })).toBeVisible({ timeout: 15_000 });
  await vibration.click();
  await expect(vibration).toHaveAttribute('aria-pressed', 'false');
  await showCode(page);
  await expect(page.locator('[role="dialog"]')).toContainText('Admit guest', { timeout: 20_000 });
  await expect(page.locator('html')).not.toHaveAttribute('data-vibrated');
});
