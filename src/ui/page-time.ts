let asleepMs = 0;
let hiddenAt: { perfMs: number; wallMs: number } | null = null;
let listening = false;

function noteHidden(): void {
  hiddenAt ??= { perfMs: performance.now(), wallMs: Date.now() };
}

/** Browsers may stop `performance.now()` while the computer sleeps, and only the wall clock shows the gap. */
function countSleep(): void {
  if (!hiddenAt || document.hidden) return;
  const seenByWall = Date.now() - hiddenAt.wallMs;
  const seenByPerf = performance.now() - hiddenAt.perfMs;
  asleepMs += Math.max(0, seenByWall - seenByPerf);
  hiddenAt = null;
}

function listen(): void {
  if (listening || typeof document === 'undefined') return;
  listening = true;
  if (document.hidden) noteHidden();
  document.addEventListener('visibilitychange', () => (document.hidden ? noteHidden() : countSleep()));
  window.addEventListener('pagehide', noteHidden);
  window.addEventListener('pageshow', countSleep);
}

/**
 * Milliseconds that have passed for this page, with the time the computer slept. The visitor's clock can be
 * wrong or be corrected at any moment, so it is only read across the moments when the page was hidden.
 * One clock for the whole page: a countdown that is opened again still knows about an earlier sleep.
 */
export function pageTimeMs(): number {
  listen();
  countSleep();
  return performance.now() + asleepMs;
}
