import { beforeEach, expect, it, vi } from 'vitest';
import type { Viewer } from '@/modules/identity';
import { INITIAL_BALLOT_ACTION_STATE } from './action-types';
import { submitBallotEntryAction, withdrawBallotEntryAction } from './actions';

let currentViewer: Viewer | null = null;
const mockSubmit = vi.fn();
const mockWithdraw = vi.fn();
const mockRevalidate = vi.fn();

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => mockRevalidate(...args) }));
vi.mock('@/db/client', () => ({ db: () => ({}) }));
vi.mock('@/modules/identity', () => ({ getViewer: async () => currentViewer }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/modules/ballot', async (orig) => {
  const actual = await orig<typeof import('@/modules/ballot')>();
  return {
    ...actual,
    submitBallotEntry: (...args: unknown[]) => mockSubmit(...args),
    withdrawBallotEntry: (...args: unknown[]) => mockWithdraw(...args),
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
    id: 'user-1',
    name: 'Alice',
    email: 'alice@example.test',
    emailVerified: true,
    role: 'customer',
    locale: 'en',
    isDemo: false,
  };
});

it('rejects missing stand/quantity with named field errors and preserves values', async () => {
    const res = await submitBallotEntryAction(
      INITIAL_BALLOT_ACTION_STATE,
      form({ locale: 'en', lotteryId: '10', slug: 'tokyo-2027-05-30', standId: '', quantity: '99' }),
    );
    expect(res.status).toBe('error');
    expect(res.fieldErrors['ballot-stand']).toBe('selectStand');
    expect(res.fieldErrors['ballot-quantity']).toBe('selectQuantity');
    expect(res.values).toEqual({ standId: '', quantity: '99' });
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it('preserves typed values and returns UNAUTHENTICATED or EMAIL_NOT_VERIFIED', async () => {
    currentViewer = null;
    const unauth = await submitBallotEntryAction(
      INITIAL_BALLOT_ACTION_STATE,
      form({ locale: 'en', lotteryId: '10', slug: 'tokyo-2027-05-30', standId: '2', quantity: '3' }),
    );
    expect(unauth.status).toBe('error');
    expect(unauth.errors[0]?.message).toBe('UNAUTHENTICATED');
    expect(unauth.values).toEqual({ standId: '2', quantity: '3' });

    currentViewer = {
      id: 'user-2',
      name: 'Bob',
      email: 'bob@example.test',
      emailVerified: false,
      role: 'customer',
      locale: 'en',
      isDemo: false,
    };
    const unverified = await submitBallotEntryAction(
      INITIAL_BALLOT_ACTION_STATE,
      form({ locale: 'en', lotteryId: '10', slug: 'tokyo-2027-05-30', standId: '2', quantity: '3' }),
    );
    expect(unverified.status).toBe('error');
    expect(unverified.errors[0]?.message).toBe('EMAIL_NOT_VERIFIED');
    expect(unverified.values).toEqual({ standId: '2', quantity: '3' });
  });

  it('submits a valid entry and revalidates /ballot and the race day page', async () => {
    mockSubmit.mockResolvedValue({ ok: true, value: { entryId: 55, standId: 2, quantity: 3, createdAt: new Date() } });
    const res = await submitBallotEntryAction(
      INITIAL_BALLOT_ACTION_STATE,
      form({ locale: 'ja', lotteryId: '10', slug: 'tokyo-2027-05-30', standId: '2', quantity: '3' }),
    );
    expect(res.status).toBe('success');
    expect(mockSubmit).toHaveBeenCalledWith({}, { userId: 'user-1', lotteryId: 10, standId: 2, quantity: 3 });
    expect(mockRevalidate).toHaveBeenCalledWith('/ja/ballot');
    expect(mockRevalidate).toHaveBeenCalledWith('/ja/race-days/tokyo-2027-05-30');
  });

  it('keeps values on domain refusal and requires confirmation to withdraw', async () => {
    mockSubmit.mockResolvedValue({ ok: false, error: 'FORBIDDEN' });
    const refused = await submitBallotEntryAction(
      INITIAL_BALLOT_ACTION_STATE,
      form({ locale: 'en', lotteryId: '10', slug: 'tokyo-2027-05-30', standId: '2', quantity: '2' }),
    );
    expect(refused.status).toBe('error');
    expect(refused.errors[0]?.message).toBe('FORBIDDEN');
    expect(refused.values).toEqual({ standId: '2', quantity: '2' });

    const missingConfirm = await withdrawBallotEntryAction(
      INITIAL_BALLOT_ACTION_STATE,
      form({ locale: 'en', entryId: '55', slug: 'tokyo-2027-05-30' }),
    );
    expect(missingConfirm.status).toBe('error');
    expect(mockWithdraw).not.toHaveBeenCalled();

    mockWithdraw.mockResolvedValue({ ok: true, value: undefined });
    const ok = await withdrawBallotEntryAction(
      INITIAL_BALLOT_ACTION_STATE,
      form({ locale: 'en', entryId: '55', slug: 'tokyo-2027-05-30', confirmWithdraw: '1' }),
    );
    expect(ok.status).toBe('success');
    expect(mockWithdraw).toHaveBeenCalledWith({}, { userId: 'user-1', entryId: 55 });
});
