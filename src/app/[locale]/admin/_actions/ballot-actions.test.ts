import { beforeEach, expect, it, vi } from 'vitest';
import type { Viewer } from '@/modules/identity';
import { INITIAL_ADMIN_ACTION_STATE } from './types';
import { createLotteryAction, drawLotteryAction } from './ballot-actions';

let currentViewer: Viewer | null = null;
const mockCreate = vi.fn();
const mockDraw = vi.fn();
const mockEnqueueAlert = vi.fn();
const mockRevalidatePath = vi.fn();
const mockRevalidateTags = vi.fn();

vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args) }));
vi.mock('@/db/client', () => ({ db: () => ({}) }));
vi.mock('@/lib/page-data', () => ({ revalidateContentTags: (...args: unknown[]) => mockRevalidateTags(...args) }));
vi.mock('@/app/[locale]/admin/_actions/viewer', () => ({ readActionViewer: async () => currentViewer }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/modules/access', () => ({
  requireActor: async (_db: unknown, viewer: Viewer | null, role: string) => {
    if (!viewer) return { ok: false, error: 'UNAUTHENTICATED' };
    return viewer.role === role ? { ok: true, value: viewer } : { ok: false, error: 'FORBIDDEN' };
  },
}));
vi.mock('@/modules/alerts', () => ({
  enqueueRaceAlertFanout: (...args: unknown[]) => mockEnqueueAlert(...args),
}));
vi.mock('@/modules/ballot', async (orig) => {
  const actual = await orig<typeof import('@/modules/ballot')>();
  return {
    ...actual,
    createLottery: (...args: unknown[]) => mockCreate(...args),
    drawLottery: (...args: unknown[]) => mockDraw(...args),
  };
});

function form(entries: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) fd.set(k, v);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  currentViewer = {
    id: 'adm-1',
    name: 'Admin',
    email: 'admin@example.test',
    emailVerified: true,
    role: 'admin',
    locale: 'en',
    isDemo: false,
  };
});

it('preserves typed date/hour values and reports field errors for invalid inputs', async () => {
    const res = await createLotteryAction(
      INITIAL_ADMIN_ACTION_STATE,
      form({
        locale: 'en',
        raceDayId: '5',
        slug: 'tokyo-2027-05-30',
        registrationOpensAt: 'bad-date',
        registrationClosesAt: '2027-05-10T10:00',
        claimWindowHours: '200',
      }),
    );
    expect(res.status).toBe('error');
    expect(res.fieldErrors['ballot-opens-at']).toBe('errors.INVALID_WINDOW');
    expect(res.fieldErrors['ballot-claim-hours']).toBe('errors.INVALID_WINDOW');
    expect(res.values?.registrationOpensAt).toBe('bad-date');
    expect(res.values?.claimWindowHours).toBe('200');
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('creates a lottery with parsed UTC timestamps and revalidates pages', async () => {
    mockCreate.mockResolvedValue({ ok: true, value: { lotteryId: 12, status: 'scheduled', seedCommitment: 'a'.repeat(64) } });
    const res = await createLotteryAction(
      INITIAL_ADMIN_ACTION_STATE,
      form({
        locale: 'ja',
        raceDayId: '5',
        slug: 'tokyo-2027-05-30',
        registrationOpensAt: '2027-05-01T09:00',
        registrationClosesAt: '2027-05-05T18:00',
        claimWindowHours: '48',
      }),
    );
    expect(res.status).toBe('success');
    expect(mockCreate).toHaveBeenCalledWith(
      {},
      currentViewer,
      {
        raceDayId: 5,
        registrationOpensAt: new Date('2027-05-01T00:00:00.000Z'),
        registrationClosesAt: new Date('2027-05-05T09:00:00.000Z'),
        claimWindowHours: 48,
      },
    );
    expect(mockRevalidateTags).toHaveBeenCalledWith(['races']);
  });

  it('requires explicit confirmation before drawing and maps errors cleanly', async () => {
    const unconfirmed = await drawLotteryAction(
      INITIAL_ADMIN_ACTION_STATE,
      form({ locale: 'en', lotteryId: '12', slug: 'tokyo-2027-05-30' }),
    );
    expect(unconfirmed.status).toBe('error');
    expect(mockDraw).not.toHaveBeenCalled();

    mockDraw.mockResolvedValue({
      ok: true,
      value: { lotteryId: 12, status: 'claim_window', entriesCount: 4, winnersCount: 2, losersCount: 2, expiredImmediatelyCount: 0, claimEndsAt: new Date(), entriesDigest: 'b'.repeat(64) },
    });
    const drawn = await drawLotteryAction(
      INITIAL_ADMIN_ACTION_STATE,
      form({ locale: 'en', lotteryId: '12', slug: 'tokyo-2027-05-30', confirmDraw: '1' }),
    );
    expect(drawn.status).toBe('success');
    expect(mockDraw).toHaveBeenCalledWith({}, currentViewer, 12, {
      onGeneralSaleOpened: expect.any(Function),
    });
    const opts = mockDraw.mock.calls[0]?.[3] as {
      onGeneralSaleOpened: (tdb: unknown, input: { raceDayId: number; version: number; dedupeSuffix: string; actorIsDemo?: boolean }) => Promise<void>;
    };
    await opts.onGeneralSaleOpened({ tx: true }, { raceDayId: 5, version: 3, dedupeSuffix: 'ballot:12', actorIsDemo: false });
    expect(mockEnqueueAlert).toHaveBeenCalledWith(
      { tx: true },
      { event: 'on_sale', raceDayId: 5, version: 3, dedupeSuffix: 'ballot:12', actorIsDemo: false },
    );
    expect(mockRevalidatePath).toHaveBeenCalledWith('/ballot/12/proof');
});

it('fails auth and demo checks in createLotteryAction before form validation', async () => {
  const invalidForm = () =>
    form({
      locale: 'en',
      raceDayId: '5',
      slug: 'tokyo-2027-05-30',
      registrationOpensAt: 'bad-date',
      registrationClosesAt: 'bad-date',
      claimWindowHours: '999',
    });

  currentViewer = null;
  const unauth = await createLotteryAction(INITIAL_ADMIN_ACTION_STATE, invalidForm());
  expect(unauth.status).toBe('error');
  expect(unauth.errors[0]?.message).toBe('unauthenticated');
  expect(unauth.fieldErrors).toEqual({});

  currentViewer = {
    id: 'cust-1',
    name: 'Customer',
    email: 'cust@example.test',
    emailVerified: true,
    role: 'customer',
    locale: 'en',
    isDemo: false,
  };
  const forbidden = await createLotteryAction(INITIAL_ADMIN_ACTION_STATE, invalidForm());
  expect(forbidden.status).toBe('error');
  expect(forbidden.errors[0]?.message).toBe('unauthorized');
  expect(forbidden.fieldErrors).toEqual({});

  currentViewer = {
    id: 'demo-adm',
    name: 'Demo Admin',
    email: 'demo-admin@example.test',
    emailVerified: true,
    role: 'admin',
    locale: 'en',
    isDemo: true,
  };
  const demo = await createLotteryAction(INITIAL_ADMIN_ACTION_STATE, invalidForm());
  expect(demo.status).toBe('error');
  expect(demo.errors[0]?.message).toBe('demoReadOnly');
  expect(demo.fieldErrors).toEqual({});
  expect(mockCreate).not.toHaveBeenCalled();
});

it('fails auth in drawLotteryAction before checking confirmDraw', async () => {
  const unconfirmedForm = () => form({ locale: 'en', lotteryId: '12', slug: 'tokyo-2027-05-30' });

  currentViewer = null;
  const unauth = await drawLotteryAction(INITIAL_ADMIN_ACTION_STATE, unconfirmedForm());
  expect(unauth.status).toBe('error');
  expect(unauth.errors[0]?.message).toBe('unauthenticated');

  currentViewer = {
    id: 'cust-1',
    name: 'Customer',
    email: 'cust@example.test',
    emailVerified: true,
    role: 'customer',
    locale: 'en',
    isDemo: false,
  };
  const forbidden = await drawLotteryAction(INITIAL_ADMIN_ACTION_STATE, unconfirmedForm());
  expect(forbidden.status).toBe('error');
  expect(forbidden.errors[0]?.message).toBe('unauthorized');
  expect(mockDraw).not.toHaveBeenCalled();
});
