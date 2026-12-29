import { beforeEach, describe, expect, it, vi } from 'vitest';

const headerMap = new Map<string, string>();
const dbSpy = vi.fn(() => {
  throw new Error('DB must not be queried on hidden HoldBar routes');
});

vi.mock('next/headers', () => ({
  headers: async () => ({
    get: (name: string) => headerMap.get(name.toLowerCase()) ?? null,
  }),
}));

vi.mock('@/db/client', () => ({
  db: dbSpy,
  queryRows: vi.fn(),
}));

describe('Item 11: HoldBarSlot skips DB queries on /admin and /pay', () => {
  beforeEach(() => {
    headerMap.clear();
    headerMap.set('cookie', 'better-auth.session_token=test-session-token');
    dbSpy.mockClear();
  });

  it.each([
    '/admin',
    '/admin/race-days',
    '/ja/admin',
    '/vi/admin/race-days',
    '/pay',
    '/pay/simulator/sim_123',
    '/ja/pay/simulator/sim_123',
    '/vi/pay/simulator/sim_123',
    '/ja/admin?tab=1',
    '/pay/simulator/sim_123#top',
    '/checkout',
    '/checkout/RRDEMO1234',
    '/ja/checkout/RRDEMO1234',
    '/vi/checkout/RRDEMO1234?step=1',
  ])(
    'does not call db() when x-rr-pathname is %s',
    async (pathname) => {
      headerMap.set('x-rr-pathname', pathname);
      const { loadActiveHoldForViewer } = await import('./hold-bar-data');
      const result = await loadActiveHoldForViewer();
      expect(result.order).toBeNull();
      expect(dbSpy).not.toHaveBeenCalled();
    },
  );
});

describe('hold bar when the database is down', () => {
  it('leaves the bar out instead of failing the whole page', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    headerMap.clear();
    headerMap.set('cookie', 'better-auth.session_token=test-session-token');
    headerMap.set('x-rr-pathname', '/season');
    const { loadActiveHoldForViewer } = await import('./hold-bar-data');

    await expect(loadActiveHoldForViewer()).resolves.toMatchObject({ order: null });
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });
});
