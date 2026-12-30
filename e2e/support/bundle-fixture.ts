import crypto from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import type { openPayDb } from '../checkout-support';
import type { Viewer } from '../../src/modules/identity';
import { changePackageStatus, createPackage, setPackageDays } from '../../src/modules/packages';

type PayDb = Awaited<ReturnType<typeof openPayDb>>;

export interface SeededBundle {
  slug: string;
  packageId: number;
}

/** An invented staff account, so the specs work on a database where nobody is an administrator yet. */
export async function createStaffActor(pool: PayDb['pool']): Promise<Viewer> {
  const id = `e2e-staff-${crypto.randomBytes(6).toString('hex')}`;
  const email = `${id}@royal-test.example`;
  await pool.query(
    `INSERT INTO users (id, name, email, email_verified, role, locale) VALUES ($1, 'Test Staff', $2, true, 'admin', 'en')`,
    [id, email],
  );
  return { id, name: 'Test Staff', email, emailVerified: true, role: 'admin', locale: 'en', isDemo: false };
}

/**
 * Puts a two-day bundle on sale. Each test passes race days no other spec uses,
 * and bundles left over from an earlier run on those days are closed first.
 */
export async function seedBundle(
  { pool, db }: PayDb,
  daySlugs: readonly [string, string],
  nameEn: string,
): Promise<SeededBundle> {
  const days = await pool.query<{ id: number; venue_id: number }>(
    'SELECT id, venue_id FROM race_days WHERE slug = ANY($1::text[]) ORDER BY first_race_at',
    [daySlugs],
  );
  const raceDayIds = days.rows.map((row) => Number(row.id));
  if (raceDayIds.length !== 2) throw new Error(`Race days ${daySlugs.join(' and ')} are missing`);
  await pool.query(
    `UPDATE packages SET status = 'closed' WHERE status = 'on_sale'
       AND id IN (SELECT package_id FROM package_race_days WHERE race_day_id = ANY($1::int[]))`,
    [raceDayIds],
  );

  const staff = await createStaffActor(pool);
  const slug = `e2e-${crypto.randomBytes(6).toString('hex')}`;
  const created = await createPackage(db, staff, {
    slug, venueId: Number(days.rows[0]!.venue_id), discountBps: 1500,
    nameEn, nameJa: `${nameEn} 日本語`, nameVi: `${nameEn} tiếng Việt`,
  });
  if (!created.ok) throw new Error(`createPackage: ${created.error}`);
  const packageId = created.value.id;
  const withDays = await setPackageDays(db, staff, { packageId, expectedVersion: created.value.version, raceDayIds });
  if (!withDays.ok) throw new Error(`setPackageDays: ${withDays.error}`);
  const onSale = await changePackageStatus(db, staff, {
    packageId, from: 'draft', to: 'on_sale', expectedVersion: withDays.value.version,
  });
  if (!onSale.ok) throw new Error(`changePackageStatus: ${onSale.error}`);
  return { slug, packageId };
}

/** Picks the first free seat on the open bundle page and moves on to the checkout. */
export async function holdFirstBundleSeat(page: Page): Promise<void> {
  // A companion seat can only be held together with a wheelchair space.
  await page.getByRole('checkbox', { name: /^[A-I]\d+$/ }).first().check();
  await page.getByRole('button', { name: 'Hold bundle seats' }).click();
  await expect(page).toHaveURL(/\/checkout\/RR/, { timeout: 20_000 });
}

/** Pays the open checkout with the simulator and returns the order code. */
export async function payOpenCheckout(page: Page): Promise<string> {
  await page.getByTestId('checkout-pay-button').click();
  await expect(page).toHaveURL(/\/pay\/simulator\//, { timeout: 20_000 });
  await page.locator('button[name="outcome"][value="succeeded"]').click();
  await expect(page.locator('#order-tickets-heading')).toBeVisible({ timeout: 20_000 });
  const code = /\/orders\/(RR[A-Z0-9]{8})/.exec(page.url())?.[1];
  if (!code) throw new Error(`No order code in ${page.url()}`);
  return code;
}
