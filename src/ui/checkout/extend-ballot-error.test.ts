import { beforeEach, describe, expect, it, vi } from 'vitest';
import enCheckout from '../../../messages/en/checkout.json';
import jaCheckout from '../../../messages/ja/checkout.json';
import viCheckout from '../../../messages/vi/checkout.json';
import enSeats from '../../../messages/en/seats.json';
import jaSeats from '../../../messages/ja/seats.json';
import viSeats from '../../../messages/vi/seats.json';

const mockGetViewer = vi.hoisted(() => vi.fn());
const mockExtendHold = vi.hoisted(() => vi.fn());

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => {
    const parts = key.split('.');
    let cur: unknown = enCheckout.checkout;
    for (const p of parts) cur = (cur as Record<string, unknown>)[p];
    return String(cur);
  },
}));
vi.mock('@/db/client', () => ({ db: () => ({}) }));
vi.mock('@/modules/identity', () => ({ getViewer: mockGetViewer }));
vi.mock('@/modules/booking', () => ({ extendHold: mockExtendHold, getLimits: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('checkout extendHoldAction and i18n copy', () => {
  it('returns clear EXTEND_BALLOT_ACTIVE message when extendHold returns BALLOT_ACTIVE', async () => {
    const { extendHoldAction } = await import('@/app/[locale]/checkout/[code]/actions');
    mockGetViewer.mockResolvedValue({ id: 'u-1' });
    mockExtendHold.mockResolvedValue({ ok: false, error: 'BALLOT_ACTIVE' });

    const fd = new FormData();
    fd.set('locale', 'en');
    fd.set('orderCode', 'RR2345678A');
    fd.set('orderId', '42');

    const res = await extendHoldAction({ status: 'idle', message: '' }, fd);
    expect(res).toEqual({ status: 'error', message: enCheckout.checkout.errors.EXTEND_BALLOT_ACTIVE });
  });

  it('defines matching ballot-active extend error copy in en, ja, and vi', () => {
    for (const data of [enCheckout, jaCheckout, viCheckout]) {
      expect(data.checkout.errors.EXTEND_BALLOT_ACTIVE.trim().length).toBeGreaterThan(0);
    }
    for (const data of [enSeats, jaSeats, viSeats]) {
      expect(data.seats.holdBar.extendErrorBallot.trim().length).toBeGreaterThan(0);
    }
  });
});
