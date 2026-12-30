import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatWaitlistDeadline } from './format-waitlist';
import {
  nextWaitlistClockState,
  type WaitlistClockState,
} from './waitlist-countdown';
import { startCountdownTicker, type CountdownHost } from '@/ui/countdown-ticker';

function createFakeHost(initialHidden = false) {
  let hidden = initialHidden;
  let nextId = 1;
  const intervals = new Map<number, () => void>();
  const timeouts = new Map<number, () => void>();
  const visListeners = new Set<() => void>();
  const focusListeners = new Set<() => void>();

  const host: CountdownHost = {
    isHidden: () => hidden,
    setInterval: (cb) => {
      const id = nextId++;
      intervals.set(id, cb);
      return id;
    },
    clearInterval: (id) => {
      intervals.delete(id);
    },
    setTimeout: (cb) => {
      const id = nextId++;
      timeouts.set(id, cb);
      return id;
    },
    clearTimeout: (id) => {
      timeouts.delete(id);
    },
    onVisibilityChange: (cb) => {
      visListeners.add(cb);
      return () => visListeners.delete(cb);
    },
    onFocus: (cb) => {
      focusListeners.add(cb);
      return () => focusListeners.delete(cb);
    },
    onPageShow: () => () => undefined,
  };

  return {
    host,
    activeIntervals: () => intervals.size,
    flushTimeouts: () => {
      for (const [id, cb] of [...timeouts.entries()]) {
        timeouts.delete(id);
        cb();
      }
    },
    fireInterval: () => {
      for (const cb of [...intervals.values()]) cb();
    },
    setHidden: (value: boolean) => {
      hidden = value;
      for (const cb of [...visListeners]) cb();
    },
    fireFocus: () => {
      for (const cb of [...focusListeners]) cb();
    },
  };
}

describe('formatWaitlistDeadline timezone crossings (C-11)', () => {
  it('shows short date and zone across midnight for Asia/Tokyo viewed in en (New York)', () => {
    const result = formatWaitlistDeadline('2027-05-30T15:15:00Z', 'Asia/Tokyo', 'en');
    expect(result.venueTime).toBe('00:15 JST');
    expect(result.viewerTime).toBe('11:15, May 30 EDT');
  });

  it('shows short date across midnight for America/New_York viewed in ja (Tokyo)', () => {
    const result = formatWaitlistDeadline('2027-05-30T15:15:00Z', 'America/New_York', 'ja');
    expect(result.venueTime).toBe('11:15 EDT');
    expect(result.viewerTime).toBe('00:15, 5/31');
  });

  it('returns null viewerTime when viewer zone matches venue zone', () => {
    const result = formatWaitlistDeadline('2027-05-30T15:15:00Z', 'Asia/Tokyo', 'ja');
    expect(result.venueTime).toBe('00:15 JST');
    expect(result.viewerTime).toBeNull();
  });

  it('returns empty venueTime and null viewerTime for invalid ISO input', () => {
    expect(formatWaitlistDeadline('not-a-date', 'Asia/Tokyo', 'en')).toEqual({
      venueTime: '',
      viewerTime: null,
    });
  });
});

describe('nextWaitlistClockState bailout (C-20)', () => {
  it('returns the exact same reference when seconds and announcement are unchanged', () => {
    const prev: WaitlistClockState = { seconds: 120, announcement: '2 minutes left' };
    expect(nextWaitlistClockState(prev, 120, '2 minutes left')).toBe(prev);
  });

  it('returns a new object when seconds or announcement changes', () => {
    const prev: WaitlistClockState = { seconds: 120, announcement: '' };
    const next = nextWaitlistClockState(prev, 119, '');
    expect(next).not.toBe(prev);
    expect(next).toEqual({ seconds: 119, announcement: '' });

    const announced = nextWaitlistClockState(next, 119, '2 minutes left');
    expect(announced).not.toBe(next);
    expect(announced).toEqual({ seconds: 119, announcement: '2 minutes left' });
  });
});

describe('startCountdownTicker visibility, focus, and stop-at-zero (C-20, C-28)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not start an interval when initially expired', () => {
    const fake = createFakeHost();
    const ticks: number[] = [];
    const stop = startCountdownTicker(() => 0, (s) => ticks.push(s), fake.host);
    expect(fake.activeIntervals()).toBe(0);
    fake.flushTimeouts();
    expect(ticks).toEqual([0]);
    stop();
  });

  it('skips interval ticks while hidden, resyncs on visibilitychange and focus, and clears at zero', () => {
    let remaining = 5;
    const fake = createFakeHost(false);
    const ticks: number[] = [];
    const stop = startCountdownTicker(() => remaining, (s) => ticks.push(s), fake.host);

    expect(fake.activeIntervals()).toBe(1);
    fake.flushTimeouts();
    expect(ticks).toEqual([5]);

    fake.setHidden(true);
    remaining = 3;
    fake.fireInterval();
    expect(ticks).toEqual([5]);

    fake.setHidden(false);
    expect(ticks).toEqual([5, 3]);

    remaining = 2;
    fake.fireFocus();
    expect(ticks).toEqual([5, 3, 2]);

    remaining = 0;
    fake.fireInterval();
    expect(ticks).toEqual([5, 3, 2, 0]);
    expect(fake.activeIntervals()).toBe(0);
    stop();
  });
});
