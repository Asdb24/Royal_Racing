import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  headerMap,
  dbSpy,
  queryRowsMock,
  getViewerMock,
  getActiveOrderMock,
  getLimitsMock,
  getPhase7LimitsMock,
  isWaitlistOrderMock,
} = vi.hoisted(() => ({
  headerMap: new Map<string, string>(),
  dbSpy: vi.fn<() => unknown>(() => {
    throw new Error('DB must not be queried on hidden HoldBar routes');
  }),
  queryRowsMock: vi.fn(),
  getViewerMock: vi.fn(),
  getActiveOrderMock: vi.fn(),
  getLimitsMock: vi.fn(),
  getPhase7LimitsMock: vi.fn(),
  isWaitlistOrderMock: vi.fn(),
}));

vi.mock('next/headers', () => ({
  headers: async () => ({
    get: (name: string) => headerMap.get(name.toLowerCase()) ?? null,
  }),
}));

vi.mock('@/db/client', () => ({
  db: dbSpy,
  queryRows: queryRowsMock,
}));

vi.mock('@/modules/identity', () => ({
  getViewer: getViewerMock,
}));

vi.mock('@/modules/booking', () => ({
  getActiveOrder: getActiveOrderMock,
  getLimits: getLimitsMock,
  getPhase7Limits: getPhase7LimitsMock,
  isWaitlistOrder: isWaitlistOrderMock,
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
  it('leaves the bar out instead of failing the whole page, and logs one line without the password', async () => {
    const log = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    dbSpy.mockImplementationOnce(() => {
      throw new Error('cannot reach postgres://royal:hunter2-secret@db:5432/royal');
    });
    headerMap.clear();
    headerMap.set('cookie', 'better-auth.session_token=test-session-token');
    headerMap.set('x-rr-pathname', '/season');
    const { loadActiveHoldForViewer } = await import('./hold-bar-data');

    await expect(loadActiveHoldForViewer()).resolves.toMatchObject({ order: null });
    expect(log).toHaveBeenCalledOnce();
    const line = String(log.mock.calls[0]![0]);
    expect(JSON.parse(line)).toMatchObject({ level: 'error', event: 'hold_bar.load_failed' });
    expect(line).not.toContain('hunter2-secret');
    log.mockRestore();
  });
});

const dbNow = '2029-02-03T04:05:06.789Z';
const events: string[] = [];

function resetClockMocks() {
  headerMap.clear();
  events.length = 0;
  dbSpy.mockReset();
  dbSpy.mockReturnValue({});
  queryRowsMock.mockReset();
  queryRowsMock.mockImplementation(async () => {
    events.push('clock');
    return [{ now: dbNow }];
  });
  getViewerMock.mockReset();
  getViewerMock.mockImplementation(async () => {
    events.push('viewer');
    return null;
  });
  getActiveOrderMock.mockReset();
  getActiveOrderMock.mockResolvedValue(null);
  getLimitsMock.mockReset();
  getLimitsMock.mockResolvedValue({ holdExtensions: 2, holdMinutes: 15 });
  getPhase7LimitsMock.mockReset();
  getPhase7LimitsMock.mockResolvedValue({ waitlistOfferMinutes: 30 });
  isWaitlistOrderMock.mockReset();
  isWaitlistOrderMock.mockResolvedValue(false);
}

function mockSignedInHold() {
  dbSpy.mockReturnValue({
    select: () => ({
      from: () => ({
        innerJoin: () => ({
          where: async () => [{ extensions: 1, resaleListingId: null, raceDaySlug: 'tokyo-2027-05-30' }],
        }),
      }),
    }),
  });
  queryRowsMock
    .mockImplementationOnce(async () => {
      events.push('clock');
      return [{ now: dbNow }];
    })
    .mockImplementationOnce(async () => {
      events.push('clock-second');
      return [{ now: '2029-02-03T05:00:00.000Z' }];
    });
  getViewerMock.mockImplementationOnce(async () => {
    events.push('viewer');
    return { id: 'viewer-42' };
  });
  getActiveOrderMock.mockResolvedValueOnce({
    orderId: 77,
    code: 'RRTEST7777',
    expiresAt: new Date('2029-02-03T04:20:06.789Z'),
    totalMinor: 5000,
    currency: 'JPY',
    resaleListingId: null,
    items: [],
  });
}

describe('hold bar server time uses DB clock_timestamp() (4a)', () => {
  beforeEach(resetClockMocks);

  it('returns DB clock_timestamp() from readActiveHold when viewer is null', async () => {
    const { readActiveHold } = await import('./hold-bar-data');
    const result = await readActiveHold(new Headers());
    expect(result).toEqual({ order: null, serverTime: dbNow, viewerId: null });
    expect(events).toEqual(['clock', 'viewer']);
    expect(queryRowsMock).toHaveBeenCalledTimes(1);
  });

  it('reuses the first clock reading when serialising a signed-in visitor hold', async () => {
    mockSignedInHold();
    const { readActiveHold } = await import('./hold-bar-data');
    const result = await readActiveHold(new Headers());
    expect(events).toEqual(['clock', 'viewer']);
    expect(queryRowsMock).toHaveBeenCalledTimes(1);
    expect(result.serverTime).toBe(dbNow);
    expect(result.viewerId).toBe('viewer-42');
    expect(result.order).toMatchObject({
      orderId: 77,
      code: 'RRTEST7777',
      raceDaySlug: 'tokyo-2027-05-30',
      extensionsLeft: 1,
    });
  });

  it('answers a signed-out visitor without the database, newer than the hold they had before signing out', async () => {
    headerMap.set('x-rr-pathname', '/season');
    const { loadActiveHoldForViewer } = await import('./hold-bar-data');
    const before = new Date().toISOString();
    const result = await loadActiveHoldForViewer();
    expect(result.order).toBeNull();
    expect(result.serverTime >= before).toBe(true);
    expect(dbSpy).not.toHaveBeenCalled();
    expect(queryRowsMock).not.toHaveBeenCalled();
  });

  it.each([-5_000, 5_000])('dates a signed-out visit by the database clock when that is %i ms off', async (offMs) => {
    vi.resetModules();
    headerMap.set('x-rr-pathname', '/season');
    const { loadActiveHoldForViewer, readActiveHold } = await import('./hold-bar-data');
    queryRowsMock.mockImplementation(async () => [{ now: new Date(Date.now() + offMs) }]);
    const signedIn = await readActiveHold(new Headers());
    const signedOut = await loadActiveHoldForViewer();
    const laterByMs = Date.parse(signedOut.serverTime) - Date.parse(signedIn.serverTime);
    expect(laterByMs).toBeGreaterThanOrEqual(0);
    expect(laterByMs).toBeLessThan(2_000);
  });
});
