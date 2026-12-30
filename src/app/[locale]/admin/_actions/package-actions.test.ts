import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Viewer } from '@/modules/identity';
import {
  changePackageStatusAction,
  createPackageAction,
  setPackageDaysAction,
  updatePackageAction,
} from './package-actions';
import { INITIAL_ADMIN_ACTION_STATE } from './types';

let currentViewer: Viewer | null = null;
const mockCreate = vi.fn();
const mockUpdate = vi.fn();
const mockSetDays = vi.fn();
const mockChangeStatus = vi.fn();

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/db/client', () => ({ db: () => ({}) }));
vi.mock('@/lib/page-data', () => ({ revalidateContentTags: vi.fn() }));
vi.mock('@/app/[locale]/admin/_actions/viewer', () => ({ readActionViewer: async () => currentViewer }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/modules/access', () => ({
  requireActor: async (_db: unknown, viewer: Viewer | null, role: string) => {
    if (!viewer) return { ok: false, error: 'UNAUTHENTICATED' };
    return viewer.role === role ? { ok: true, value: viewer } : { ok: false, error: 'FORBIDDEN' };
  },
}));
vi.mock('@/modules/packages', () => ({
  createPackage: (...args: unknown[]) => mockCreate(...args),
  updatePackage: (...args: unknown[]) => mockUpdate(...args),
  setPackageDays: (...args: unknown[]) => mockSetDays(...args),
  changePackageStatus: (...args: unknown[]) => mockChangeStatus(...args),
}));

function form(entries: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) fd.set(k, v);
  return fd;
}

const admin: Viewer = {
  id: 'admin-1',
  name: 'Admin',
  email: 'admin@example.test',
  emailVerified: true,
  role: 'admin',
  locale: 'en',
  isDemo: false,
};

const customer: Viewer = {
  id: 'cust-1',
  name: 'Customer',
  email: 'cust@example.test',
  emailVerified: true,
  role: 'customer',
  locale: 'en',
  isDemo: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  currentViewer = null;
});

describe('package admin actions auth checks precede input validation', () => {
  it.each([
    { label: 'unauthenticated', viewer: null, expected: 'unauthenticated' },
    { label: 'customer', viewer: customer, expected: 'unauthorized' },
  ])('rejects $label actors before validating discount, days, or status', async ({ viewer, expected }) => {
    currentViewer = viewer;

    const created = await createPackageAction(
      INITIAL_ADMIN_ACTION_STATE,
      form({ locale: 'en', slug: 'bad', venueId: '1', discountPercent: 'not-a-number' }),
    );
    expect(created.status).toBe('error');
    expect(created.errors[0]?.message).toBe(expected);
    expect(created.fieldErrors).toEqual({});

    const updated = await updatePackageAction(
      INITIAL_ADMIN_ACTION_STATE,
      form({ locale: 'en', packageId: '1', version: '1', discountPercent: '999' }),
    );
    expect(updated.status).toBe('error');
    expect(updated.errors[0]?.message).toBe(expected);
    expect(updated.fieldErrors).toEqual({});

    const days = await setPackageDaysAction(
      INITIAL_ADMIN_ACTION_STATE,
      form({ locale: 'en', packageId: '1', version: '1', raceDayIds: 'abc,0' }),
    );
    expect(days.status).toBe('error');
    expect(days.errors[0]?.message).toBe(expected);
    expect(days.fieldErrors).toEqual({});

    const status = await changePackageStatusAction(
      INITIAL_ADMIN_ACTION_STATE,
      form({ locale: 'en', packageId: '1', version: '1', from: 'bogus', to: 'invalid' }),
    );
    expect(status.status).toBe('error');
    expect(status.errors[0]?.message).toBe(expected);
    expect(status.fieldErrors).toEqual({});

    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockSetDays).not.toHaveBeenCalled();
    expect(mockChangeStatus).not.toHaveBeenCalled();
  });
});

describe('package admin actions allow authorised admins', () => {
  it('allows an authorised admin to run all four package actions', async () => {
    currentViewer = admin;
    const ok = { ok: true as const, value: { slug: 'spring-pass', version: 2 } };
    mockCreate.mockResolvedValueOnce(ok);
    mockUpdate.mockResolvedValueOnce(ok);
    mockSetDays.mockResolvedValueOnce(ok);
    mockChangeStatus.mockResolvedValueOnce(ok);

    const created = await createPackageAction(
      INITIAL_ADMIN_ACTION_STATE,
      form({ locale: 'en', slug: 'spring-pass', venueId: '1', discountPercent: '10' }),
    );
    expect(created.status).toBe('success');

    const updated = await updatePackageAction(
      INITIAL_ADMIN_ACTION_STATE,
      form({ locale: 'en', packageId: '1', version: '1', discountPercent: '15' }),
    );
    expect(updated.status).toBe('success');

    const days = await setPackageDaysAction(
      INITIAL_ADMIN_ACTION_STATE,
      form({ locale: 'en', packageId: '1', version: '1', raceDayIds: '1,2' }),
    );
    expect(days.status).toBe('success');

    const status = await changePackageStatusAction(
      INITIAL_ADMIN_ACTION_STATE,
      form({ locale: 'en', packageId: '1', version: '1', from: 'draft', to: 'on_sale' }),
    );
    expect(status.status).toBe('success');

    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(mockSetDays).toHaveBeenCalledTimes(1);
    expect(mockChangeStatus).toHaveBeenCalledTimes(1);
  });
});
