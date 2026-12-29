/**
 * Pure, clock-injectable scroll-reveal controller for /season rows.
 * Skips entrance animations only when the user jumps far, flings fast over a sustained
 * window, or the device drops frames — never because of a single discrete 100px wheel notch.
 */

export const MAX_ROW_SLOTS = 6;
const FAST_WINDOW_MS = 160;
const MIN_FAST_DURATION_MS = 40;
const MIN_FAST_TRAVEL_PX = 350;
const FAST_SPEED_PX_PER_MS = 3.2;
const JUMP_MIN_PX = 1100;
const JUMP_VIEWPORT_RATIO = 1.25;
const SLOW_FRAME_MS = 36;
const DROPPED_FRAME_HOLD_MS = 300;

interface ScrollSample {
  y: number;
  t: number;
}

export interface SeasonScrollRevealOptions {
  initialY: number;
  initialNow: number;
  getViewportHeight: () => number;
}

export interface SeasonScrollRevealController {
  onScroll: (y: number, now: number) => void;
  /** Returns true when another animation frame should be scheduled to finish settling a jump. */
  onFrame: (now: number) => boolean;
  shouldSkipImmediately: (now: number) => boolean;
  shouldSkipOnDeferredReveal: (queuedAt: number, revealNow: number) => boolean;
}

function pruneSamples(samples: ScrollSample[], now: number): ScrollSample[] {
  const cutoff = now - FAST_WINDOW_MS;
  let keepFrom = 0;
  while (keepFrom < samples.length - 1 && samples[keepFrom]!.t < cutoff) {
    keepFrom += 1;
  }
  return keepFrom > 0 ? samples.slice(keepFrom) : samples;
}

function isSustainedFast(samples: readonly ScrollSample[]): boolean {
  if (samples.length < 2) return false;
  const first = samples[0]!;
  const last = samples[samples.length - 1]!;
  const duration = last.t - first.t;
  if (duration < MIN_FAST_DURATION_MS) return false;
  let travel = 0;
  for (let i = 1; i < samples.length; i += 1) {
    travel += Math.abs(samples[i]!.y - samples[i - 1]!.y);
  }
  return travel >= MIN_FAST_TRAVEL_PX && travel / duration > FAST_SPEED_PX_PER_MS;
}

export function createSeasonScrollRevealController(
  opts: SeasonScrollRevealOptions,
): SeasonScrollRevealController {
  let prevY = opts.initialY;
  let frameTravel = 0;
  let jumpStage = 0;
  let droppedFrameUntil = 0;
  let scrollFrameStart: number | null = null;
  let samples: ScrollSample[] = [{ y: opts.initialY, t: opts.initialNow }];

  const jumpThreshold = () => Math.max(JUMP_MIN_PX, opts.getViewportHeight() * JUMP_VIEWPORT_RATIO);

  const onScroll = (y: number, now: number): void => {
    const delta = Math.abs(y - prevY);
    prevY = y;
    if (delta === 0) return;

    if (scrollFrameStart === null) scrollFrameStart = now;
    frameTravel += delta;
    if (delta >= jumpThreshold() || frameTravel >= jumpThreshold()) {
      jumpStage = 2;
      samples = [{ y, t: now }];
      return;
    }
    samples = pruneSamples([...samples, { y, t: now }], now);
  };

  const onFrame = (now: number): boolean => {
    if (scrollFrameStart !== null) {
      if (now - scrollFrameStart > SLOW_FRAME_MS) droppedFrameUntil = now + DROPPED_FRAME_HOLD_MS;
      scrollFrameStart = null;
    }
    frameTravel = 0;
    if (jumpStage > 0) jumpStage -= 1;
    return jumpStage > 0;
  };

  const shouldSkipImmediately = (now: number): boolean => {
    samples = pruneSamples(samples, now);
    return jumpStage > 0 || now < droppedFrameUntil || isSustainedFast(samples);
  };

  const shouldSkipOnDeferredReveal = (queuedAt: number, revealNow: number): boolean => {
    if (revealNow - queuedAt > SLOW_FRAME_MS) {
      droppedFrameUntil = revealNow + DROPPED_FRAME_HOLD_MS;
      return true;
    }
    return shouldSkipImmediately(revealNow);
  };

  return { onScroll, onFrame, shouldSkipImmediately, shouldSkipOnDeferredReveal };
}
