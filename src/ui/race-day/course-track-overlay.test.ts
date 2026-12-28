import { describe, expect, it } from 'vitest';
import { getTrackOverlaySpec } from './course-track-overlay';

describe('course-track-overlay geometry', () => {
  it('matches oval viewBox and mirrors right-handed courses', () => {
    const left = getTrackOverlaySpec('left', true);
    const right = getTrackOverlaySpec('right', true);

    expect(left.viewBox).toBe('92 24 1016 530');
    expect(left.mirrored).toBe(false);
    expect(right.viewBox).toBe('92 24 1016 530');
    expect(right.mirrored).toBe(true);
    expect(left.segments.map((s) => s.code)).toEqual(['bend', 'main', 'finish', 'standing']);
  });

  it('matches Obihiro 200m straight viewBox without mirroring', () => {
    const straight = getTrackOverlaySpec('straight', true);
    expect(straight.viewBox).toBe('92 140 1016 240');
    expect(straight.mirrored).toBe(false);
    expect(straight.segments.map((s) => s.code)).toEqual(['bend', 'main', 'finish', 'standing']);
    for (const seg of straight.segments) {
      expect(seg.d.length).toBeGreaterThan(5);
    }
  });
});
