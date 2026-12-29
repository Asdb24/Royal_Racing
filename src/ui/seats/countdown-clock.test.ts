import { describe, expect, it } from 'vitest';
import {
  anchorRenderedDeadline,
  computeRemainingSeconds,
  createClockAnchor,
  formatMmSs,
  isUrgentCountdown,
  nextCountdownMilestone,
} from './countdown-clock';

describe('countdown clock', () => {
  it('computes remaining time from server timestamps even when client clock is wrong', () => {
    const serverTime = '2027-05-01T15:00:00.000Z';
    const expiresAt = '2027-05-01T15:10:00.000Z';
    // Client wall clock wrongly thinks it is year 2001
    const wrongWallNow = Date.parse('2001-01-01T00:00:00.000Z');
    const anchor = createClockAnchor(expiresAt, serverTime, 1000, wrongWallNow);

    expect(computeRemainingSeconds(anchor, 1000, wrongWallNow)).toBe(600);
    expect(computeRemainingSeconds(anchor, 31_000, wrongWallNow + 30_000)).toBe(570);
  });

  it('keeps counting from the first arrival when Back brings the same render again', () => {
    const renderedAt = '2027-05-01T15:00:00.000Z';
    const expiresAt = '2027-05-01T15:10:00.000Z';
    const wall = Date.parse('2027-05-01T18:42:00.000Z');
    const first = anchorRenderedDeadline(expiresAt, renderedAt, 1000, wall);
    expect(computeRemainingSeconds(first, 1000, wall)).toBe(600);

    const again = anchorRenderedDeadline(expiresAt, renderedAt, 241_000, wall + 240_000);
    expect(computeRemainingSeconds(again, 241_000, wall + 240_000)).toBe(360);

    const fresh = anchorRenderedDeadline(expiresAt, '2027-05-01T15:05:00.000Z', 301_000, wall + 300_000);
    expect(computeRemainingSeconds(fresh, 301_000, wall + 300_000)).toBe(300);
  });

  it('catches up accurately after laptop sleep when performance.now pauses', () => {
    const serverTime = '2027-05-01T15:00:00.000Z';
    const expiresAt = '2027-05-01T15:10:00.000Z';
    const startWall = Date.parse('2027-05-01T15:00:00.000Z');
    const anchor = createClockAnchor(expiresAt, serverTime, 5000, startWall);

    // After sleep, performance.now barely moved (+2s) while wall clock jumped +8 minutes
    expect(computeRemainingSeconds(anchor, 7000, startWall + 480_000)).toBe(120);
    // Sleep past expiration returns 0
    expect(computeRemainingSeconds(anchor, 9000, startWall + 700_000)).toBe(0);
  });

  it('ignores client wall clock jumping backward using monotonic elapsed time', () => {
    const serverTime = '2027-05-01T15:00:00.000Z';
    const expiresAt = '2027-05-01T15:10:00.000Z';
    const startWall = Date.parse('2027-05-01T15:00:00.000Z');
    const anchor = createClockAnchor(expiresAt, serverTime, 10_000, startWall);

    expect(computeRemainingSeconds(anchor, 70_000, startWall - 300_000)).toBe(540);
  });

  it('returns 0 safely for invalid or already-expired dates', () => {
    const invalid = createClockAnchor('not-a-date', '2027-05-01T15:00:00.000Z', 0, 0);
    expect(computeRemainingSeconds(invalid, 0, 0)).toBe(0);

    const expired = createClockAnchor(
      '2027-05-01T14:59:00.000Z',
      '2027-05-01T15:00:00.000Z',
      0,
      0,
    );
    expect(computeRemainingSeconds(expired, 0, 0)).toBe(0);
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
