import { beforeEach, expect, it, vi } from 'vitest';
import type { Viewer } from '@/modules/identity';
import {
  holdBallotGeneralAction,
  holdBallotGeneralFormAction,
  holdBallotSeatsAction,
  holdBallotSeatsFormAction,
} from './ballot-hold-actions';

let currentViewer: Viewer | null = null;
const mockHoldSeats = vi.fn();
const mockHoldGeneral = vi.fn();
const mockRedirect = vi.fn((url: string) => {
  throw new Error(`REDIRECT:${url}`);
});

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => mockRedirect(url) }));
vi.mock('@/db/client', () => ({
  db: () => ({
    select: () => ({
      from: () => ({
        innerJoin: () => ({
          where: async () => [{ extensions: 0, raceDaySlug: 'tokyo-2027-05-30' }],
        }),
      }),
    }),
  }),
  queryRows: async () => [{ now: new Date('2027-05-20T10:00:00Z') }],
}));
vi.mock('@/modules/identity', () => ({ getViewer: async () => currentViewer }));
vi.mock('@/modules/booking', async (orig) => {
  const actual = await orig<typeof import('@/modules/booking')>();
  return {
    ...actual,
    getLimits: async () => ({ holdMinutes: 10, ticketsPerDay: 6, salesCloseMinutes: 60, holdExtensions: 2 }),
  };
});
vi.mock('@/modules/ballot', async (orig) => {
  const actual = await orig<typeof import('@/modules/ballot')>();
  return {
    ...actual,
    holdBallotSeats: (...args: unknown[]) => mockHoldSeats(...args),
    holdBallotGeneral: (...args: unknown[]) => mockHoldGeneral(...args),
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  currentViewer = {
    id: 'winner-1',
    name: 'Winner',
    email: 'winner@example.test',
    emailVerified: true,
    role: 'customer',
    locale: 'en',
    isDemo: false,
  };
});

it('validates input and calls holdBallotSeats / holdBallotGeneral', async () => {
    expect(await holdBallotSeatsAction(-1, { seatIds: [1], locale: 'en' })).toEqual({
      ok: false,
      error: { code: 'INVALID_SELECTION' },
    });
    expect(await holdBallotSeatsAction(10, { seatIds: [1, 1], locale: 'en' })).toEqual({
      ok: false,
      error: { code: 'INVALID_SELECTION' },
    });

    const held = {
      orderId: 9,
      code: 'RR23456789',
      expiresAt: new Date('2027-05-20T10:10:00Z'),
      totalMinor: 5000,
      currency: 'JPY' as const,
      items: [{ seatId: 1, standCode: 'main' as const, row: 'A', number: 1, priceMinor: 5000 }],
    };
    mockHoldSeats.mockResolvedValue({ ok: true, value: held });
    const res = await holdBallotSeatsAction(10, { seatIds: [1], locale: 'en' });
    expect(res.ok).toBe(true);
    expect(mockHoldSeats).toHaveBeenCalledWith(expect.anything(), {
      userId: 'winner-1',
      entryId: 10,
      seatIds: [1],
      locale: 'en',
    });

    mockHoldGeneral.mockResolvedValue({ ok: false, error: { code: 'BALLOT_WRONG_STAND' } });
    expect(await holdBallotGeneralAction(10, { standId: 4, count: 2, locale: 'en' })).toEqual({
      ok: false,
      error: { code: 'BALLOT_WRONG_STAND' },
    });
  });

  it('redirects no-JS form actions straight to checkout on success and back with error on refusal', async () => {
    mockHoldSeats.mockResolvedValue({
      ok: true,
      value: {
        orderId: 9,
        code: 'RR23456789',
        expiresAt: new Date('2027-05-20T10:10:00Z'),
        totalMinor: 5000,
        currency: 'JPY',
        items: [{ seatId: 1, standCode: 'main', row: 'A', number: 1, priceMinor: 5000 }],
      },
    });
    const fd = new FormData();
    fd.set('locale', 'en');
    fd.set('slug', 'tokyo-2027-05-30');
    fd.set('stand', 'main');
    fd.set('entryId', '10');
    fd.append('seatId', '1');
    await expect(holdBallotSeatsFormAction(fd)).rejects.toThrow('REDIRECT:/checkout/RR23456789');

    mockHoldGeneral.mockResolvedValue({ ok: false, error: { code: 'BALLOT_WINDOW_EXPIRED' } });
    const gen = new FormData();
    gen.set('locale', 'vi');
    gen.set('slug', 'tokyo-2027-05-30');
    gen.set('entryId', '10');
    gen.set('standId', '4');
    gen.set('count', '2');
    await expect(holdBallotGeneralFormAction(gen)).rejects.toThrow(
      'REDIRECT:/vi/race-days/tokyo-2027-05-30?stand=standing&holdError=BALLOT_WINDOW_EXPIRED',
    );
});
