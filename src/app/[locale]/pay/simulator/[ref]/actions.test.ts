import { beforeEach, describe, expect, it, vi } from 'vitest';
import { INITIAL_SIMULATOR_STATE } from './action-types';

const { expireEarly, loadSession } = vi.hoisted(() => ({
  expireEarly: vi.fn<(db: unknown, orderId: number, userId: string) => Promise<boolean>>(),
  loadSession: vi.fn<() => Promise<unknown>>(),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/server', () => ({ after: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); },
}));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/db/client', () => ({ db: () => 'the database' }));
vi.mock('@/env', () => ({ env: () => ({ SITE_URL: 'http://localhost:3000', PAYMENT_SIMULATOR_SECRET: 's'.repeat(32) }) }));
vi.mock('@/modules/identity', () => ({ getViewer: async () => ({ id: 'u-1' }) }));
vi.mock('@/modules/outbox', () => ({ expirePendingOrderEarly: expireEarly }));
vi.mock('@/modules/payments', () => ({ SIMULATOR_SIGNATURE_HEADER: 'x-sig', signSimulatorWebhook: () => 'signed' }));
vi.mock('./simulator-data', () => ({ loadSimulatorSession: loadSession }));

const session = (orderStatus: string, paymentStatus: string) => ({
  gatewayRef: 'sim_1', orderId: 7, orderCode: 'RR23456789', amountMinor: 8000, currency: 'JPY', orderStatus, paymentStatus,
});
const webhook = vi.fn<typeof fetch>();

async function replyLate() {
  const { simulateOutcomeAction } = await import('./actions');
  const form = new FormData();
  form.set('locale', 'en');
  form.set('gatewayRef', 'sim_1');
  form.set('outcome', 'late');
  return simulateOutcomeAction(INITIAL_SIMULATOR_STATE, form);
}

beforeEach(() => {
  vi.clearAllMocks();
  loadSession.mockReset();
  webhook.mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal('fetch', webhook);
  loadSession.mockResolvedValueOnce(session('pending', 'open'));
});

describe('"the bank replies late" on the payment simulator', () => {
  it('ends the order of the person who is paying, then sends the payment', async () => {
    expireEarly.mockResolvedValue(true);
    await expect(replyLate()).rejects.toThrow('REDIRECT /orders/RR23456789?returning=1');
    expect(expireEarly).toHaveBeenCalledExactlyOnceWith('the database', 7, 'u-1');
    expect(webhook).toHaveBeenCalledOnce();
  });

  it('still sends it when the order had just run out by itself', async () => {
    expireEarly.mockResolvedValue(false);
    loadSession.mockResolvedValueOnce(session('expired', 'expired'));
    await expect(replyLate()).rejects.toThrow('REDIRECT');
    expect(webhook).toHaveBeenCalledOnce();
  });

  it('sends nothing when the order was paid in another tab and this payment was left open', async () => {
    expireEarly.mockResolvedValue(false);
    loadSession.mockResolvedValueOnce(session('paid', 'open'));
    await expect(replyLate()).rejects.toThrow(/^REDIRECT \/orders\/RR23456789$/);
    expect(webhook).not.toHaveBeenCalled();
  });

  it('sends nothing when the order is gone', async () => {
    expireEarly.mockResolvedValue(false);
    loadSession.mockResolvedValueOnce(null);
    expect(await replyLate()).toEqual({ status: 'error', message: 'errorGeneric' });
    expect(webhook).not.toHaveBeenCalled();
  });

  it.each([['paid', 'succeeded'], ['cancelled', 'expired'], ['expired', 'declined']])('sends nothing when the order is already %s', async (orderStatus, paymentStatus) => {
    expireEarly.mockResolvedValue(false);
    loadSession.mockResolvedValueOnce(session(orderStatus, paymentStatus));
    expect(await replyLate()).toMatchObject({ status: 'closed', paymentStatus });
    expect(webhook).not.toHaveBeenCalled();
  });
});
