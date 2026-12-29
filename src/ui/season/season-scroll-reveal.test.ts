import { describe, expect, it } from 'vitest';
import { createSeasonScrollRevealController } from './season-scroll-reveal';

function runWheelSeries(
  hz: 60 | 120,
  stepPx: number,
  intervalMs: number,
  count: number,
  viewportHeight = 900,
) {
  const frameMs = 1000 / hz;
  let now = 0;
  let y = 0;
  const ctrl = createSeasonScrollRevealController({
    initialY: y,
    initialNow: now,
    getViewportHeight: () => viewportHeight,
  });

  const results: boolean[] = [];
  for (let i = 0; i < count; i += 1) {
    const gap = i === 0 ? intervalMs : Math.max(0, intervalMs - frameMs);
    now += gap;
    y += stepPx;
    ctrl.onScroll(y, now);
    const immediateSkip = ctrl.shouldSkipImmediately(now);
    const queuedAt = now;
    now += frameMs;
    ctrl.onFrame(now);
    const deferredSkip = immediateSkip || ctrl.shouldSkipOnDeferredReveal(queuedAt, now);
    results.push(deferredSkip);
  }
  return results;
}

describe('createSeasonScrollRevealController reading speeds (P2-6 / C9)', () => {
  for (const hz of [60, 120] as const) {
    it(`animates 100px discrete wheel notches every 450ms at ${hz} Hz`, () => {
      const skipped = runWheelSeries(hz, 100, 450, 8);
      expect(skipped.every((s) => s === false)).toBe(true);
    });

    it(`animates consecutive 100px wheel notches (90ms spacing) at ${hz} Hz`, () => {
      const skipped = runWheelSeries(hz, 100, 90, 10);
      expect(skipped.every((s) => s === false)).toBe(true);
    });

    it(`animates a single scrollBy(0, 100) notch at ${hz} Hz`, () => {
      const skipped = runWheelSeries(hz, 100, 500, 1);
      expect(skipped).toEqual([false]);
    });

    it(`animates a Space key scroll (~85% of viewport) instant and smooth at ${hz} Hz`, () => {
      const instant = runWheelSeries(hz, 765, 400, 1, 900);
      expect(instant).toEqual([false]);

      const frameMs = 1000 / hz;
      const smoothSteps = Math.round(300 / frameMs);
      const smooth = runWheelSeries(hz, 765 / smoothSteps, frameMs, smoothSteps, 900);
      expect(smooth.every((s) => s === false)).toBe(true);
    });

    it(`animates touch swipes and slow scrollbar drags (2.0 px/ms) at ${hz} Hz`, () => {
      const frameMs = 1000 / hz;
      const skipped = runWheelSeries(hz, 2.0 * frameMs, frameMs, 25, 900);
      expect(skipped.every((s) => s === false)).toBe(true);
    });
  }
});

describe('createSeasonScrollRevealController fast flings and jumps (P2-6 / C9)', () => {
  for (const hz of [60, 120] as const) {
    it(`skips during a sustained fast fling (> 3.5 px/ms over >= 400px) at ${hz} Hz`, () => {
      const frameMs = 1000 / hz;
      const skipped = runWheelSeries(hz, 4.0 * frameMs, frameMs, 20, 900);
      expect(skipped.slice(-5).every((s) => s === true)).toBe(true);
    });

    it(`skips on an anchor jump (1200px) then animates a subsequent slow 100px scroll at ${hz} Hz`, () => {
      const frameMs = 1000 / hz;
      let now = 0;
      const ctrl = createSeasonScrollRevealController({
        initialY: 0,
        initialNow: now,
        getViewportHeight: () => 900,
      });

      now += frameMs;
      ctrl.onScroll(1200, now);
      expect(ctrl.shouldSkipImmediately(now)).toBe(true);

      let keepTicking = ctrl.onFrame(now + frameMs);
      now += frameMs;
      expect(ctrl.shouldSkipImmediately(now)).toBe(true);

      while (keepTicking) {
        now += frameMs;
        keepTicking = ctrl.onFrame(now);
      }
      expect(ctrl.shouldSkipImmediately(now)).toBe(false);

      now += 60;
      ctrl.onScroll(1300, now);
      expect(ctrl.shouldSkipImmediately(now)).toBe(false);
      const queuedAt = now;
      now += frameMs;
      ctrl.onFrame(now);
      expect(ctrl.shouldSkipOnDeferredReveal(queuedAt, now)).toBe(false);
    });
  }
});

describe('createSeasonScrollRevealController dropped frames and accumulation (P2-6 / C9)', () => {

  it('skips immediately when frames are dropped (45ms) even with small 40px steps', () => {
    let now = 0;
    let y = 0;
    const ctrl = createSeasonScrollRevealController({
      initialY: y,
      initialNow: now,
      getViewportHeight: () => 900,
    });

    const skipped: boolean[] = [];
    for (let i = 0; i < 6; i += 1) {
      now += 10;
      y += 40;
      ctrl.onScroll(y, now);
      const immediate = ctrl.shouldSkipImmediately(now);
      const queuedAt = now;
      now += 45;
      ctrl.onFrame(now);
      skipped.push(immediate || ctrl.shouldSkipOnDeferredReveal(queuedAt, now));
    }
    expect(skipped.every((s) => s === true)).toBe(true);
  });

  it('does not treat a 500ms idle pause between notches as a dropped frame', () => {
    let now = 0;
    let y = 0;
    const ctrl = createSeasonScrollRevealController({
      initialY: y,
      initialNow: now,
      getViewportHeight: () => 900,
    });

    for (let i = 0; i < 5; i += 1) {
      now += 500;
      y += 100;
      ctrl.onScroll(y, now);
      expect(ctrl.shouldSkipImmediately(now)).toBe(false);
      const queuedAt = now;
      now += 16;
      ctrl.onFrame(now);
      expect(ctrl.shouldSkipOnDeferredReveal(queuedAt, now)).toBe(false);
    }
  });

  it('accumulates multiple scroll events within the same frame to detect jumps', () => {
    const ctrl = createSeasonScrollRevealController({
      initialY: 0,
      initialNow: 0,
      getViewportHeight: () => 900,
    });
    ctrl.onScroll(400, 2);
    ctrl.onScroll(800, 4);
    ctrl.onScroll(1200, 6);
    expect(ctrl.shouldSkipImmediately(6)).toBe(true);
  });
});
