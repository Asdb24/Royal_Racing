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
  requireActor: async (_db: unknown, viewer: Viewer | null) => {
    if (!viewer) return { ok: false, error: 'UNAUTHENTICATED' };
    return viewer.role === 'admin' ? { ok: true, value: viewer } : { ok: false, error: 'FORBIDDEN' };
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
