import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHookDriver, stubWakeGlobals } from '@/ui/testing-hooks';
import { getWaitlistLabels } from './labels';

const serverTimeIso = '2027-05-01T12:00:00.000Z';

describe('WaitlistCountdown when the page takes a while to start', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers({ now: Date.parse(serverTimeIso) });
    stubWakeGlobals();
  });

  afterEach(() => {
    vi.doUnmock('react');
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function startThreeSecondsLate(expiresAtIso: string) {
    const driver = createHookDriver();
    const { noteRenderArrival } = await import('@/ui/seats/countdown-clock');
    const { pageTimeMs } = await import('@/ui/page-time');
    const { WaitlistCountdown } = await import('./waitlist-countdown');
    noteRenderArrival(serverTimeIso, pageTimeMs());
    await vi.advanceTimersByTimeAsync(3_000);
    const onExpiredChange = vi.fn();
    driver.run(() =>
      WaitlistCountdown({ expiresAtIso, serverTimeIso, venueTimezone: 'America/New_York', locale: 'en', onExpiredChange }));
    await vi.advanceTimersByTimeAsync(0);
    const state = driver.states[0] as { seconds: number; announcement: string };
    driver.cleanup();
    return { state, onExpiredChange };
  }

  it('tells the visitor and the page about an offer that ended in the meantime', async () => {
    const { state, onExpiredChange } = await startThreeSecondsLate('2027-05-01T12:00:02.000Z');
    expect(state).toEqual({ seconds: 0, announcement: getWaitlistLabels('en').offer.announceExpired });
    expect(onExpiredChange).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('stays quiet about an offer that the server already drew as ended', async () => {
    const { state, onExpiredChange } = await startThreeSecondsLate('2027-05-01T11:59:59.000Z');
    expect(state).toEqual({ seconds: 0, announcement: '' });
    expect(onExpiredChange).not.toHaveBeenCalled();
  });
});
