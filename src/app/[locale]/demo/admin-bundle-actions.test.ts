import { eq } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { packages, raceDays } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { enableDemoModeForTest } from '@/modules/demo/demo-test-fixtures';
import type { Viewer } from '@/modules/identity';
import { createOnSalePackage, seedPackageWorld, type PackageTestWorld } from '@/modules/packages/package-test-fixtures';
import { changePackageStatusAction, createPackageAction, setPackageDaysAction, updatePackageAction } from '@/app/[locale]/admin/_actions/package-actions';
import { updateRaceDayScheduleAction } from '@/app/[locale]/admin/_actions/race-day-schedule-action';
import { INITIAL_ADMIN_ACTION_STATE as init, type AdminActionState } from '@/app/[locale]/admin/_actions/types';

enableDemoModeForTest();

let db: Db;
let fx: PackageTestWorld;
let viewer: Viewer;

vi.mock('@/db/client', async () => ({ ...(await vi.importActual<typeof import('@/db/client')>('@/db/client')), db: () => db }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/page-data', () => ({ revalidateContentTags: vi.fn() }));
vi.mock('@/app/[locale]/admin/_actions/viewer', () => ({ readActionViewer: async () => viewer }));

function form(entries: Record<string, string | number>): FormData {
  const fd = new FormData();
  for (const [key, value] of Object.entries({ locale: 'en', ...entries })) fd.set(key, String(value));
  return fd;
}

const message = (state: AdminActionState) => [state.status, state.errors[0]?.message];
const READ_ONLY = ['error', 'demoReadOnly'];

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedPackageWorld(db);
  viewer = fx.demoAdmin;
});

it('tells the demo admin that real bundles and race times are read-only, and leaves them as they were', async () => {
  const packageId = await createOnSalePackage(db, fx.admin, fx);
  const before = await db.select().from(packages).where(eq(packages.id, packageId));
  const day = await db.select().from(raceDays).where(eq(raceDays.id, fx.dayIds[0]));
  const target = { packageId, version: before[0]!.version };

  expect(message(await updatePackageAction(init, form({ ...target, nameEn: 'Taken over' })))).toEqual(READ_ONLY);
  expect(message(await setPackageDaysAction(init, form({ ...target, raceDayIds: fx.dayIds[0] })))).toEqual(READ_ONLY);
  expect(message(await changePackageStatusAction(init, form({ ...target, from: 'on_sale', to: 'closed' })))).toEqual(READ_ONLY);
  expect(message(await updateRaceDayScheduleAction(init, form({
    raceDayId: fx.dayIds[0], version: day[0]!.version, slug: fx.daySlugs[0], firstRaceAt: '2099-01-01T03:00:00Z', note: 'moved',
  })))).toEqual(READ_ONLY);

  expect(await db.select().from(packages).where(eq(packages.id, packageId))).toEqual(before);
  expect(await db.select().from(raceDays).where(eq(raceDays.id, fx.dayIds[0]))).toEqual(day);
});

it('lets the demo admin make, fill and close a demo bundle', async () => {
  const names = { nameEn: 'Demo', nameJa: 'デモ', nameVi: 'Dùng thử' };
  expect((await createPackageAction(init, form({ slug: 'demo-pass', venueId: fx.venueId, discountPercent: 10, ...names }))).status).toBe('success');
  const read = async () => (await db.select().from(packages).where(eq(packages.slug, 'demo-pass')))[0]!;
  expect((await read()).isDemo).toBe(true);

  const target = async () => ({ packageId: (await read()).id, version: (await read()).version });
  expect((await updatePackageAction(init, form({ ...(await target()), nameEn: 'Demo two days' }))).status).toBe('success');
  expect((await setPackageDaysAction(init, form({ ...(await target()), raceDayIds: `${fx.dayIds[0]},${fx.dayIds[1]}` }))).status).toBe('success');
  expect((await changePackageStatusAction(init, form({ ...(await target()), from: 'draft', to: 'on_sale' }))).status).toBe('success');
  expect((await changePackageStatusAction(init, form({ ...(await target()), from: 'on_sale', to: 'closed' }))).status).toBe('success');
  expect(await read()).toMatchObject({ nameEn: 'Demo two days', status: 'closed' });
});

it('rejects demo- prefixed slug from a real admin on pkg-slug', async () => {
  viewer = fx.admin;
  const names = { nameEn: 'Real', nameJa: '公式', nameVi: 'Gói thật' };
  const res = await createPackageAction(
    init,
    form({ slug: 'demo-reserved-name', venueId: fx.venueId, discountPercent: 10, ...names }),
  );
  expect(res.status).toBe('error');
  expect(res.fieldErrors['pkg-slug']).toBe('errors.RESERVED_DEMO_SLUG');
});
