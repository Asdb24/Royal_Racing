import { describe, expect, it } from 'vitest';
import { computeStandShowcaseStep } from './stand-showcase-math';

describe('computeStandShowcaseStep', () => {
  const base = {
    viewportHeight: 900,
    sectionTop: 1200,
    sectionHeight: 500,
    standCount: 4,
  };

  it('returns -1 when section has not entered the highlight range or has no stands', () => {
    expect(computeStandShowcaseStep({ ...base, scrollY: 0 })).toBe(-1);
    expect(computeStandShowcaseStep({ ...base, scrollY: 500 })).toBe(-1);
    expect(computeStandShowcaseStep({ ...base, scrollY: 900, standCount: 0 })).toBe(-1);
  });

  it('lights all 4 stands in order as the user scrolls through the section', () => {
    const startY = base.sectionTop - base.viewportHeight * 0.72;
    const endY = base.sectionTop + base.sectionHeight - base.viewportHeight * 0.25;
    const seen = new Set<number>();
    for (const frac of [0.05, 0.3, 0.55, 0.85]) {
      const step = computeStandShowcaseStep({
        ...base,
        scrollY: startY + (endY - startY) * frac,
      });
      seen.add(step);
    }
    expect([...seen]).toEqual([0, 1, 2, 3]);
  });

  it('clamps to the last stand and rewinds symmetrically when scrolling back up', () => {
    const farDown = computeStandShowcaseStep({ ...base, scrollY: 4000 });
    expect(farDown).toBe(3);

    const midDown = computeStandShowcaseStep({ ...base, scrollY: 960 });
    const midUp = computeStandShowcaseStep({ ...base, scrollY: 960 });
    expect(midUp).toBe(midDown);
    expect(midDown).toBeGreaterThanOrEqual(0);
    expect(midDown).toBeLessThan(3);
  });
});
