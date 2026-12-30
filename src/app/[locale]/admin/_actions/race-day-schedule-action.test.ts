import { beforeEach, expect, it, vi } from 'vitest';
import type { Viewer } from '@/modules/identity';
import { updateRaceDayScheduleAction } from './race-day-schedule-action';
import { INITIAL_ADMIN_ACTION_STATE } from './types';

let currentViewer: Viewer | null = null;
const mockGetTimezone = vi.fn();
const mockUpdateSchedule = vi.fn();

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
vi.mock('@/modules/admin', () => ({
  getAdminRaceDayTimezone: (...args: unknown[]) => mockGetTimezone(...args),
  updateRaceDaySchedule: (...args: unknown[]) => mockUpdateSchedule(...args),
}));

function form(entries: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) fd.set(k, v);
  return fd;
}

const realAdmin: Viewer = {
  id: 'adm-1',
  name: 'Admin',
  email: 'admin@example.test',
  emailVerified: true,
  role: 'admin',
  locale: 'en',
  isDemo: false,
};

const demoAdmin: Viewer = { ...realAdmin, id: 'demo-adm', isDemo: true };
const customer: Viewer = { ...realAdmin, id: 'cust-1', role: 'customer' };

beforeEach(() => {
  vi.clearAllMocks();
  currentViewer = realAdmin;
  mockGetTimezone.mockResolvedValue({ ok: true, value: 'Asia/Tokyo' });
});

it('checks auth and demo policy before date validation or timezone lookup', async () => {
  const badForm = () =>
    form({ locale: 'en', raceDayId: '5', version: '1', firstRaceAt: 'not-a-date', timezone: 'Invalid/Zone' });

  currentViewer = null;
  const unauth = await updateRaceDayScheduleAction(INITIAL_ADMIN_ACTION_STATE, badForm());
  expect(unauth.errors[0]?.message).toBe('unauthenticated');
  expect(unauth.fieldErrors).toEqual({});

  currentViewer = customer;
  const forbidden = await updateRaceDayScheduleAction(INITIAL_ADMIN_ACTION_STATE, badForm());
  expect(forbidden.errors[0]?.message).toBe('unauthorized');
  expect(forbidden.fieldErrors).toEqual({});

  currentViewer = demoAdmin;
  const demo = await updateRaceDayScheduleAction(INITIAL_ADMIN_ACTION_STATE, badForm());
  expect(demo.errors[0]?.message).toBe('demoReadOnly');
  expect(demo.fieldErrors).toEqual({});

  expect(mockGetTimezone).not.toHaveBeenCalled();
  expect(mockUpdateSchedule).not.toHaveBeenCalled();
});

it.each(['Invalid/Zone', 'UTC'])(
  'ignores forged form timezone %s and parses firstRaceAt in the DB timezone Asia/Tokyo',
  async (forgedTz) => {
    mockUpdateSchedule.mockResolvedValue({
      ok: true,
      value: {
        id: 5,
        version: 2,
        firstRaceAt: new Date('2027-05-30T01:00:00.000Z'),
        timeEstimated: false,
        dateStatus: 'confirmed',
        truncatedPendingOrders: 0,
        alertsEnqueued: [],
      },
    });

    const res = await updateRaceDayScheduleAction(
      INITIAL_ADMIN_ACTION_STATE,
      form({
        locale: 'en',
        raceDayId: '5',
        version: '1',
        slug: 'tokyo-2027-05-30',
        timezone: forgedTz,
        firstRaceAt: '2027-05-30T10:00',
        dateStatus: 'confirmed',
        note: 'Official post time',
      }),
    );

    expect(res.status).toBe('success');
    expect(mockGetTimezone).toHaveBeenCalledWith({}, realAdmin, 5);
    expect(mockUpdateSchedule).toHaveBeenCalledWith(
      {},
      realAdmin,
      expect.objectContaining({
        raceDayId: 5,
        expectedVersion: 1,
        firstRaceAt: new Date('2027-05-30T01:00:00.000Z'),
      }),
    );
  },
);

it('returns NOT_FOUND when the race day timezone lookup finds no row', async () => {
  mockGetTimezone.mockResolvedValue({ ok: true, value: null });
  const res = await updateRaceDayScheduleAction(
    INITIAL_ADMIN_ACTION_STATE,
    form({ locale: 'en', raceDayId: '999', version: '1', firstRaceAt: '2027-05-30T10:00' }),
  );
  expect(res.status).toBe('error');
  expect(res.errors[0]?.message).toBe('errors.NOT_FOUND');
  expect(mockUpdateSchedule).not.toHaveBeenCalled();
});

it('maps LOTTERY_ACTIVE to the schedule-first-race-at field', async () => {
  mockUpdateSchedule.mockResolvedValue({ ok: false, error: 'LOTTERY_ACTIVE' });
  const res = await updateRaceDayScheduleAction(
    INITIAL_ADMIN_ACTION_STATE,
    form({ locale: 'en', raceDayId: '5', version: '1', firstRaceAt: '2027-05-30T10:00' }),
  );
  expect(res.status).toBe('error');
  expect(res.fieldErrors['schedule-first-race-at']).toBe('errors.LOTTERY_ACTIVE');
});
