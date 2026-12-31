import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHookDriver, stubWakeGlobals } from '@/ui/testing-hooks';
import type { HoldBarOrder } from './hold-bar';

const order = (code: string, expiresAt = '2027-05-01T12:10:00.000Z'): HoldBarOrder => ({
  orderId: 1,
  code,
  expiresAt,
  totalMinor: 12000,
  currency: 'USD',
  raceDaySlug: 'churchill-downs-2027-05-01',
  extensionsLeft: 2,
  holdDurationSeconds: 600,
  items: [{ seatId: 1, standCode: 'main', row: 'E', number: 9, priceMinor: 12000 }],
});
const at = (time: string) => `2027-05-01T${time}.000Z`;

type Store = typeof import('./hold-store');
let store: Store;

beforeEach(async () => {
  vi.resetModules();
  store = await import('./hold-store');
});

describe('hold store', () => {
  it('drops an answer older than what is already shown', () => {
    store.offerHold({ order: order('RRNEW'), serverTime: at('12:00:05') });
    expect(store.offerHold({ order: null, serverTime: at('12:00:01') })).toBe(false);
    expect(store.latestHold()?.order?.code).toBe('RRNEW');
  });

  it('does not bring a dismissed hold back when Back mounts the same render again', () => {
    const rendered = { order: order('RROLD'), serverTime: at('12:00:00') };
    store.offerRenderedHold(rendered);
    expect(store.offerHold({ order: null, serverTime: at('12:00:00') })).toBe(true);
    store.offerRenderedHold(rendered);
    expect(store.latestHold()?.order).toBeNull();
  });

  it('ignores a page that was drawn without looking for a hold', () => {
    store.offerHold({ order: order('RRKEEP'), serverTime: at('12:00:00') });
    store.offerRenderedHold({ order: null, serverTime: '' });
    expect(store.latestHold()?.order?.code).toBe('RRKEEP');
  });

  it('takes news from another tab, but not late news', async () => {
    const heard = vi.fn();
    const stop = store.subscribeHold(heard);
    const otherTab = new BroadcastChannel('rr-hold-sync');
    try {
      otherTab.postMessage({ order: order('RRSECOND'), serverTime: at('12:01:00') });
      await vi.waitFor(() => expect(store.latestHold()?.order?.code).toBe('RRSECOND'));
      otherTab.postMessage({ order: order('RRFIRST'), serverTime: at('12:00:00') });
      otherTab.postMessage({ order: null, serverTime: at('12:02:00') });
      await vi.waitFor(() => expect(store.latestHold()?.serverTime).toBe(at('12:02:00')));
      expect(store.latestHold()?.order).toBeNull();
      expect(heard).toHaveBeenCalledTimes(2);
    } finally {
      otherTab.close();
      stop();
    }
  });

  it('tells the other tabs about a change made here', async () => {
    const stop = store.subscribeHold(() => {});
    const otherTab = new BroadcastChannel('rr-hold-sync');
    const heard = vi.fn();
    otherTab.onmessage = (event: MessageEvent<unknown>) => heard(event.data);
    try {
      const change = { order: order('RRMINE'), serverTime: at('12:00:00') };
      store.publishHold(change);
      await vi.waitFor(() => expect(heard).toHaveBeenCalledWith(change));
    } finally {
      otherTab.close();
      stop();
    }
  });
});

describe('changes made after a checkout page was drawn', () => {
  const rendered = { orderCode: 'RRPAGE', expiresAt: at('12:10:00'), renderedAt: at('12:00:00') };

  it('says nothing about the same hold or older news', () => {
    expect(store.changedSinceRender(null, rendered)).toBeNull();
    expect(store.changedSinceRender({ order: order('RRPAGE'), serverTime: at('12:01:00') }, rendered)).toBeNull();
    expect(store.changedSinceRender({ order: null, serverTime: at('12:00:00') }, rendered)).toBeNull();
  });

  it('names a second change differently, so a refresh already under way is followed by another', () => {
    const extended = store.changedSinceRender({ order: order('RRPAGE', at('12:20:00')), serverTime: at('12:01:00') }, rendered);
    const extendedAgain = store.changedSinceRender({ order: order('RRPAGE', at('12:30:00')), serverTime: at('12:02:00') }, rendered);
    const released = store.changedSinceRender({ order: null, serverTime: at('12:03:00') }, rendered);
    expect(new Set([null, extended, extendedAgain, released]).size).toBe(4);
  });
});

describe('a hold that looked finished', () => {
  it('counts as another reading once the server answers again that it is active', async () => {
    const { holdReading } = await import('./use-hold');
    const ended = holdReading({ order: order('RRJUMP'), serverTime: at('12:01:00') });
    expect(holdReading({ order: order('RRJUMP'), serverTime: at('12:01:00') })).toBe(ended);
    expect(holdReading({ order: order('RRJUMP'), serverTime: at('12:01:08') })).not.toBe(ended);
  });

  it('useLiveHold ends a hold that ran out while the computer slept', async () => {
    vi.resetModules();
    vi.useFakeTimers({ now: Date.parse(at('12:00:00')) });
    const { setHidden } = stubWakeGlobals();
    const driver = createHookDriver({ useMemo: <T,>(fn: () => T) => fn(), useSyncExternalStore: () => null });
    const held = order('RRSLEEP');
    let shown: HoldBarOrder | null = null;
    try {
      const { useLiveHold } = await import('./use-hold');
      const draw = () => driver.run(() => { shown = useLiveHold(held, at('12:00:00')); });
      draw();
      expect(shown).toBe(held);
      setHidden(true);
      vi.setSystemTime(Date.now() + 700_000);
      setHidden(false);
      draw();
      expect(shown).toBeNull();
      expect(driver.states[0]).not.toBeNull();
    } finally {
      driver.cleanup();
      vi.doUnmock('react');
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('useLiveHold returns null synchronously and skips setTimeout when remaining time is <= 0 (4c)', async () => {
    vi.resetModules();
    const setTimeoutSpy = vi.fn(() => 1 as unknown as ReturnType<typeof setTimeout>);
    vi.stubGlobal('window', { setTimeout: setTimeoutSpy, clearTimeout: vi.fn() });
    const effects: Array<() => void | (() => void)> = [];
    vi.doMock('react', () => ({
      useMemo: <T,>(fn: () => T) => fn(),
      useState: <T,>(init: T) => [init, vi.fn()] as const,
      useSyncExternalStore: () => null,
      useEffect: (fn: () => void | (() => void)) => {
        effects.push(fn);
      },
    }));
    const { useLiveHold } = await import('./use-hold');
    try {
      const expiredResult = useLiveHold(order('RREXP', at('12:00:00')), at('12:00:05'));
      expect(expiredResult).toBeNull();
      for (const eff of effects) eff();
      expect(setTimeoutSpy).not.toHaveBeenCalled();
    } finally {
      vi.doUnmock('react');
      vi.unstubAllGlobals();
    }
  });
});
