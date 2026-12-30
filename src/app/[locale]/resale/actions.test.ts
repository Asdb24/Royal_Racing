import { beforeEach, describe, expect, it, vi } from 'vitest';
import { INITIAL_HOLD_RESALE_STATE } from './action-types';

const redirectMock = vi.fn((target: string) => {
  const err = new Error(`NEXT_REDIRECT:${target}`);
  (err as Error & { digest: string }).digest = `NEXT_REDIRECT;replace;${target};303;`;
  throw err;
});
const revalidatePathMock = vi.fn();
const holdResaleListingMock = vi.fn();
const getViewerMock = vi.fn();
const headersMock = vi.fn(async () => new Headers());

vi.mock('next/navigation', () => ({ redirect: redirectMock }));
vi.mock('next/cache', () => ({ revalidatePath: revalidatePathMock }));
vi.mock('next/headers', () => ({ headers: headersMock }));
vi.mock('@/db/client', () => ({ db: () => ({}) }));
vi.mock('@/env', () => ({ isDemoMode: () => false }));
vi.mock('@/modules/demo', () => ({ isDemoResetInProgress: async () => false }));
vi.mock('@/modules/identity', () => ({
  getViewer: getViewerMock,
  safeNext: (v: unknown) => (typeof v === 'string' && v.startsWith('/') ? v : '/'),
}));
vi.mock('@/modules/resale', () => ({ holdResaleListing: holdResaleListingMock }));

function makeForm(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('holdResaleListingStateAction validation and auth', () => {
  it('returns INVALID_INPUT state for invalid listing ids without calling redirect', async () => {
    const { holdResaleListingStateAction } = await import('./actions');
    const result = await holdResaleListingStateAction(
      INITIAL_HOLD_RESALE_STATE,
      makeForm({ listingId: 'abc', locale: 'en' }),
    );
    expect(result).toEqual({
      attemptId: 1,
      status: 'error',
      errorCode: 'INVALID_INPUT',
      refreshRequired: false,
    });
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it('redirects unauthenticated visitors to sign-in with next pointing back to the listing', async () => {
    getViewerMock.mockResolvedValueOnce(null);
    const { holdResaleListingStateAction } = await import('./actions');
    await expect(
      holdResaleListingStateAction(
        INITIAL_HOLD_RESALE_STATE,
        makeForm({ listingId: '42', locale: 'ja' }),
      ),
    ).rejects.toThrow('NEXT_REDIRECT:/ja/sign-in?next=%2Fja%2Fresale%2F42');
  });
});

describe('holdResaleListingStateAction outcomes', () => {
  it('marks stale listing errors for refresh and revalidates listing and market paths', async () => {
    getViewerMock.mockResolvedValueOnce({ id: 'u1', isDemo: false, emailVerified: true });
    holdResaleListingMock.mockResolvedValueOnce({ ok: false, error: 'LISTING_CURRENTLY_HELD' });
    const { holdResaleListingStateAction } = await import('./actions');
    const result = await holdResaleListingStateAction(
      INITIAL_HOLD_RESALE_STATE,
      makeForm({ listingId: '42', locale: 'vi' }),
    );
    expect(result).toEqual({
      attemptId: 1,
      status: 'error',
      errorCode: 'LISTING_CURRENTLY_HELD',
      refreshRequired: true,
    });
    expect(revalidatePathMock).toHaveBeenCalledWith('/vi/resale/42');
    expect(revalidatePathMock).toHaveBeenCalledWith('/vi/resale');
  });

  it('keeps non-stale errors without forcing refresh', async () => {
    getViewerMock.mockResolvedValueOnce({ id: 'u1', isDemo: false, emailVerified: true });
    holdResaleListingMock.mockResolvedValueOnce({ ok: false, error: 'TOO_MANY_REQUESTS' });
    const { holdResaleListingStateAction } = await import('./actions');
    const result = await holdResaleListingStateAction(
      { attemptId: 2, status: 'error', errorCode: 'TOO_MANY_REQUESTS', refreshRequired: false },
      makeForm({ listingId: '42', locale: 'en' }),
    );
    expect(result).toEqual({
      attemptId: 3,
      status: 'error',
      errorCode: 'TOO_MANY_REQUESTS',
      refreshRequired: false,
    });
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });

  it('redirects to checkout on successful hold', async () => {
    getViewerMock.mockResolvedValueOnce({ id: 'u1', isDemo: false, emailVerified: true });
    holdResaleListingMock.mockResolvedValueOnce({
      ok: true,
      value: { order: { code: 'RR23456789' }, reusedExisting: false },
    });
    const { holdResaleListingStateAction } = await import('./actions');
    await expect(
      holdResaleListingStateAction(
        INITIAL_HOLD_RESALE_STATE,
        makeForm({ listingId: '42', locale: 'en' }),
      ),
    ).rejects.toThrow('NEXT_REDIRECT:/checkout/RR23456789');
  });
});
