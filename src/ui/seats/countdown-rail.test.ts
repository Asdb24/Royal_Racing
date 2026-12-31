import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHookDriver, stubWakeGlobals } from '@/ui/testing-hooks';
import type { HoldBarOrder } from './hold-bar';
import { getSeatLabels } from './labels';
import type { CheckActiveHold } from './use-hold-bar-sync';

const order = (code = 'RR23456789', expiresAt = '2027-05-01T12:10:00.000Z'): HoldBarOrder => ({
  orderId: 42,
  code,
  expiresAt,
  totalMinor: 12000,
  currency: 'USD',
  raceDaySlug: 'churchill-downs-2027-05-01',
  extensionsLeft: 2,
  holdDurationSeconds: 600,
  items: [{ seatId: 1, standCode: 'main', row: 'E', number: 9, priceMinor: 12000 }],
});

describe('useHoldPoll immediate check & recovery (U-12 / UI-NEW-4)', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    stubWakeGlobals();
  });

  afterEach(() => {
    vi.doUnmock('react');
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('calls onActive on active response, polls immediately on checkNowToken, and stops when active=false', async () => {
    const driver = createHookDriver();
    const { useHoldPoll } = await import('./use-hold-bar-sync');
    const onActive = vi.fn();
    const onRanOut = vi.fn();
    const check = vi.fn<CheckActiveHold>(async () => ({
      active: true,
      order: order(),
      serverTime: '2027-05-01T12:00:00.000Z',
    }));

    driver.run(() => useHoldPoll({ active: true, orderId: 42, checkNowToken: 0, onActive, onRanOut, onCheckActiveHold: check }));
    await vi.advanceTimersByTimeAsync(0);
    expect(check).toHaveBeenCalledTimes(1);
    expect(onActive).toHaveBeenCalledTimes(1);

    driver.run(() => useHoldPoll({ active: true, orderId: 42, checkNowToken: 1, onActive, onRanOut, onCheckActiveHold: check }));
    await vi.advanceTimersByTimeAsync(0);
    expect(check).toHaveBeenCalledTimes(2);
    expect(onActive).toHaveBeenCalledTimes(2);

    driver.run(() => useHoldPoll({ active: false, orderId: 42, checkNowToken: 1, onActive, onRanOut, onCheckActiveHold: check }));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(check).toHaveBeenCalledTimes(2);
    driver.cleanup();
  });

  it('queues one follow-up poll when checkNowToken changes while a poll is in flight', async () => {
    const driver = createHookDriver();
    const { useHoldPoll } = await import('./use-hold-bar-sync');
    let resolveFirst!: (val: Awaited<ReturnType<CheckActiveHold>>) => void;
    const check = vi.fn<CheckActiveHold>()
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
      .mockResolvedValueOnce({ active: true, order: order(), serverTime: '2027-05-01T12:00:05.000Z' });

    driver.run(() => useHoldPoll({ active: true, orderId: 42, checkNowToken: 0, onRanOut: vi.fn(), onCheckActiveHold: check }));
    expect(check).toHaveBeenCalledTimes(1);

    driver.run(() => useHoldPoll({ active: true, orderId: 42, checkNowToken: 1, onRanOut: vi.fn(), onCheckActiveHold: check }));
    expect(check).toHaveBeenCalledTimes(1);

    resolveFirst({ active: true, order: order(), serverTime: '2027-05-01T12:00:00.000Z' });
    await vi.advanceTimersByTimeAsync(0);
    expect(check).toHaveBeenCalledTimes(2);
    driver.cleanup();
  });
});

describe('useHoldPoll pace', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    stubWakeGlobals();
  });

  afterEach(() => {
    vi.doUnmock('react');
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('asks about the new hold when the hold changes while a poll is in flight', async () => {
    const driver = createHookDriver();
    const { useHoldPoll } = await import('./use-hold-bar-sync');
    let resolveFirst!: (val: Awaited<ReturnType<CheckActiveHold>>) => void;
    const newer = { active: true as const, order: order('RRNEWER234'), serverTime: '2027-05-01T12:00:05.000Z' };
    const check = vi.fn<CheckActiveHold>()
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
      .mockResolvedValue(newer);
    const onOldActive = vi.fn();
    const onNewActive = vi.fn();

    driver.run(() => useHoldPoll({ active: true, orderId: 42, checkNowToken: 0, onActive: onOldActive, onRanOut: vi.fn(), onCheckActiveHold: check }));
    driver.run(() => useHoldPoll({ active: true, orderId: 43, checkNowToken: 0, onActive: onNewActive, onRanOut: vi.fn(), onCheckActiveHold: check }));
    expect(check).toHaveBeenCalledTimes(1);

    resolveFirst({ active: true, order: order(), serverTime: '2027-05-01T12:00:00.000Z' });
    await vi.advanceTimersByTimeAsync(0);
    expect(check).toHaveBeenCalledTimes(2);
    expect(onOldActive).not.toHaveBeenCalled();
    expect(onNewActive).toHaveBeenCalledTimes(1);
    driver.cleanup();
  });

  it('keeps asking once a minute after a hold ran out', async () => {
    const driver = createHookDriver();
    const { useHoldPoll } = await import('./use-hold-bar-sync');
    const onRanOut = vi.fn();
    const check = vi.fn<CheckActiveHold>(async () => ({
      active: false,
      ranOut: true,
      serverTime: '2027-05-01T12:11:00.000Z',
    }));
    driver.run(() => useHoldPoll({ active: true, orderId: 42, everyMs: 60_000, onRanOut, onCheckActiveHold: check }));
    await vi.advanceTimersByTimeAsync(59_000);
    expect(check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(check).toHaveBeenCalledTimes(2);
    driver.cleanup();
  });
});

function withRailClock() {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers({ now: Date.parse('2027-05-01T12:00:00.000Z') });
  });

  afterEach(() => {
    vi.doUnmock('react');
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
}

describe('CountdownRail on the page clock', () => {
  withRailClock();

  it('ignores a corrected clock, counts sleep while hidden, and announces a hold that came back', async () => {
    const { winListeners, setHidden } = stubWakeGlobals();
    const driver = createHookDriver();
    const { CountdownRail } = await import('./countdown-rail');
    const labels = getSeatLabels('en').countdown;
    const onExpire = vi.fn();

    driver.run(() => CountdownRail({
      expiresAt: '2027-05-01T12:10:00.000Z',
      serverTime: '2027-05-01T12:00:00.000Z',
      totalDurationSeconds: 600,
      onExpire,
      labels,
    }));
    await vi.advanceTimersByTimeAsync(1_000);
    vi.setSystemTime(Date.parse('2027-05-01T12:15:00.000Z'));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(onExpire).not.toHaveBeenCalled();
    expect((driver.states[0] as { seconds: number }).seconds).toBe(598);

    // Alt-tab focus without visibilitychange must not subtract a forward NTP jump.
    for (const fn of winListeners.get('focus') ?? []) fn(new Event('focus'));
    expect(onExpire).not.toHaveBeenCalled();
    expect((driver.states[0] as { seconds: number }).seconds).toBe(598);

    // Leaving the tab afterwards must not turn that same correction into sleep.
    setHidden(true);
    setHidden(false);
    expect(onExpire).not.toHaveBeenCalled();
    expect((driver.states[0] as { seconds: number }).seconds).toBe(598);

    setHidden(true);
    vi.setSystemTime(Date.now() + 700_000);
    setHidden(false);
    expect(onExpire).toHaveBeenCalledTimes(1);
    expect((driver.states[0] as { seconds: number }).seconds).toBe(0);

    driver.run(() => CountdownRail({
      expiresAt: '2027-05-01T12:01:32.000Z',
      serverTime: '2027-05-01T12:00:02.000Z',
      totalDurationSeconds: 600,
      onExpire,
      labels,
    }));
    await vi.advanceTimersByTimeAsync(0);
    expect((driver.states[0] as { seconds: number; announcement: string }).seconds).toBe(90);
    expect((driver.states[0] as { seconds: number; announcement: string }).announcement).toContain(
      labels.announceTwoMinMinutes.replace('{minutes}', '10'),
    );
    driver.cleanup();
  });
});

describe('CountdownRail opened again or ended by the server', () => {
  withRailClock();

  it('still knows about an earlier sleep when Back opens the same render again', async () => {
    const { setHidden } = stubWakeGlobals();
    const driver = createHookDriver();
    const { CountdownRail } = await import('./countdown-rail');
    const props = {
      expiresAt: '2027-05-01T12:10:00.000Z',
      serverTime: '2027-05-01T12:00:00.000Z',
      totalDurationSeconds: 600,
      labels: getSeatLabels('en').countdown,
    };
    driver.run(() => CountdownRail(props));
    await vi.advanceTimersByTimeAsync(1_000);
    setHidden(true);
    vi.setSystemTime(Date.now() + 480_000);
    setHidden(false);
    expect((driver.states[0] as { seconds: number }).seconds).toBe(119);
    driver.cleanup();

    driver.run(() => CountdownRail(props));
    await vi.advanceTimersByTimeAsync(1_000);
    expect((driver.states[0] as { seconds: number }).seconds).toBe(118);
    driver.cleanup();
  });

  it('announces an end that falls between the drawing and the first look', async () => {
    stubWakeGlobals();
    const driver = createHookDriver();
    const { noteRenderArrival } = await import('./countdown-clock');
    const { pageTimeMs } = await import('@/ui/page-time');
    const { CountdownRail } = await import('./countdown-rail');
    const labels = getSeatLabels('en').countdown;
    const serverTime = '2027-05-01T12:00:00.000Z';
    noteRenderArrival(serverTime, pageTimeMs());
    await vi.advanceTimersByTimeAsync(3_000);
    driver.run(() => CountdownRail({ expiresAt: '2027-05-01T12:00:02.000Z', serverTime, labels }));
    await vi.advanceTimersByTimeAsync(0);
    expect(driver.states[0]).toMatchObject({ seconds: 0, announcement: labels.announceExpired });
    driver.cleanup();
  });

  it('announces the end that the server reports while this clock still has time', async () => {
    stubWakeGlobals();
    const driver = createHookDriver();
    const { CountdownRail } = await import('./countdown-rail');
    const labels = getSeatLabels('en').countdown;
    const draw = (expired: boolean) => driver.run(() => CountdownRail({
      expiresAt: '2027-05-01T12:10:00.000Z',
      serverTime: '2027-05-01T12:00:00.000Z',
      expired,
      labels,
    }));
    draw(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect((driver.states[0] as { announcement: string }).announcement).toBe('');
    draw(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(driver.states[0]).toMatchObject({ seconds: 0, announcement: labels.announceExpired });
    driver.cleanup();
  });
});

describe('HoldBar persistent alert live region (U-18)', () => {
  afterEach(() => {
    vi.doUnmock('@/i18n/navigation');
  });

  it('keeps role="alert" mounted when there is no error', async () => {
    vi.resetModules();
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    vi.doMock('@/i18n/navigation', () => ({
      usePathname: () => '/race-days/churchill-downs-2027-05-01',
      Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode; [key: string]: unknown }) =>
        createElement('a', { href, ...rest }, children),
    }));
    const { HoldBar } = await import('./hold-bar');
    const html = renderToStaticMarkup(
      createElement(HoldBar, {
        initialOrder: order(),
        initialServerTime: '2027-05-01T12:00:00.000Z',
        locale: 'en',
      }),
    );
    expect(html).toContain('role="alert"');
  });
});
