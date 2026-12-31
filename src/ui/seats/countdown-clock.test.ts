import { describe, expect, it } from 'vitest';
import {
  anchorRenderedDeadline,
  computeRemainingSeconds,
  createClockAnchor,
  formatMmSs,
  isUrgentCountdown,
  nextCountdownMilestone,
  noteRenderArrival,
  secondsLeftAtRender,
} from './countdown-clock';

const RENDERED = '2027-05-01T15:00:00.000Z';
const EXPIRES = '2027-05-01T15:10:00.000Z';

describe('countdown clock', () => {
  it('counts from the server timestamps and the time that has passed on the page', () => {
    const anchor = createClockAnchor(EXPIRES, RENDERED, 1000);
    expect(computeRemainingSeconds(anchor, 1000)).toBe(600);
    expect(computeRemainingSeconds(anchor, 31_000)).toBe(570);
    expect(computeRemainingSeconds(anchor, 700_000)).toBe(0);
    expect(secondsLeftAtRender(EXPIRES, RENDERED)).toBe(600);
  });

  it('keeps counting from the first arrival when Back brings the same render again', () => {
    const first = anchorRenderedDeadline(EXPIRES, RENDERED, 1000);
    expect(computeRemainingSeconds(first, 1000)).toBe(600);

    const again = anchorRenderedDeadline(EXPIRES, RENDERED, 241_000);
    expect(computeRemainingSeconds(again, 241_000)).toBe(360);

    const fresh = anchorRenderedDeadline(EXPIRES, '2027-05-01T15:05:00.000Z', 301_000);
    expect(computeRemainingSeconds(fresh, 301_000)).toBe(300);
  });

  it('forgets only the oldest arrivals, so a page left open does not keep collecting them', () => {
    const base = Date.parse('2027-06-01T00:00:00.000Z');
    for (let i = 0; i <= 500; i++) noteRenderArrival(base + i, i);
    expect(noteRenderArrival(base + 500, 9_999)).toBe(500);
    expect(noteRenderArrival(base + 100, 9_999)).toBe(100);
    expect(noteRenderArrival(base, 9_999)).toBe(9_999);
  });

  it('returns 0 safely for invalid or already-expired dates', () => {
    expect(computeRemainingSeconds(createClockAnchor('not-a-date', RENDERED, 0), 0)).toBe(0);
    expect(computeRemainingSeconds(createClockAnchor('2027-05-01T14:59:00.000Z', RENDERED, 0), 0)).toBe(0);
  });
});

describe('countdown milestones and formatting', () => {
  it('fires screen-reader milestones only at 5m, 2m, and 0s', () => {
    expect(nextCountdownMilestone(600, null)).toBeNull();
    expect(nextCountdownMilestone(301, null)).toBeNull();
    expect(nextCountdownMilestone(300, null)).toBe('five_min');
    expect(nextCountdownMilestone(299, 'five_min')).toBeNull();
    expect(nextCountdownMilestone(121, 'five_min')).toBeNull();
    expect(nextCountdownMilestone(120, 'five_min')).toBe('two_min');
    expect(nextCountdownMilestone(119, 'two_min')).toBeNull();
    expect(nextCountdownMilestone(1, 'two_min')).toBeNull();
    expect(nextCountdownMilestone(0, 'two_min')).toBe('expired');
    expect(nextCountdownMilestone(0, 'expired')).toBeNull();
    // Sleep jumps straight from >5m to 90s: announce 2m directly
    expect(nextCountdownMilestone(90, null)).toBe('two_min');
  });

  it('formats mm:ss and flags urgent finish color strictly within the final 2 minutes', () => {
    expect(formatMmSs(600)).toBe('10:00');
    expect(formatMmSs(120)).toBe('2:00');
    expect(formatMmSs(5)).toBe('0:05');
    expect(formatMmSs(0)).toBe('0:00');
    expect(formatMmSs(-10)).toBe('0:00');
    expect(formatMmSs(Number.NaN)).toBe('0:00');

    expect(isUrgentCountdown(121)).toBe(false);
    expect(isUrgentCountdown(120)).toBe(true);
    expect(isUrgentCountdown(1)).toBe(true);
    expect(isUrgentCountdown(0)).toBe(false);
  });
});
