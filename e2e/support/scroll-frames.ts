import type { Browser, Page } from '@playwright/test';

export interface ScrollFrames {
  totalFrames: number;
  slow: number;
  ratio: number;
  maxDelta: number;
}

export async function measureScrollFrames(
  page: Page,
  startY: number,
  travel: number,
  totalFrames = 60,
): Promise<ScrollFrames> {
  return page.evaluate(
    async ({ y0, span, frames }) => {
      const deltas: number[] = [];
      let last = performance.now();
      for (let i = 1; i <= frames; i += 1) {
        window.scrollTo(0, Math.round(y0 + (span * i) / frames));
        await new Promise((r) => requestAnimationFrame(r));
        const now = performance.now();
        deltas.push(now - last);
        last = now;
      }
      const slow = deltas.filter((d) => d > 33).length;
      return { totalFrames: frames, slow, ratio: slow / deltas.length, maxDelta: Math.round(Math.max(...deltas)) };
    },
    { y0: startY, span: travel, frames: totalFrames },
  );
}

/** A run without motion that drops more frames than this was disturbed or is genuinely slow. */
const CALM_SLOW_RATIO = 0.05;
const MAX_RUNS = 41;
const MAX_DURATION_MS = 140_000;

async function slowFrameRatio(
  browser: Browser,
  path: string,
  reducedMotion: 'reduce' | 'no-preference',
): Promise<number> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion });
  try {
    const page = await context.newPage();
    await page.goto(path, { waitUntil: 'networkidle' });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.waitForTimeout(250);
    const maxY = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    return (await measureScrollFrames(page, 0, maxY)).ratio;
  } finally {
    await context.close();
  }
}

/**
 * Share of slow frames that motion adds to a full scroll under a 4x CPU throttle, one value per round.
 * Each run with motion sits between two calm runs without it. A noisy `after` run is never reused as
 * the next round's `before`, so the next round re-measures a calm baseline first.
 */
export async function motionCostPerRound(
  browser: Browser,
  path: string,
  rounds = 5,
  maxDurationMs = MAX_DURATION_MS,
): Promise<number[]> {
  const startedAt = Date.now();
  const extra: number[] = [];
  let runs = 0;
  let before: number | null = null;

  while (extra.length < rounds && runs < MAX_RUNS && Date.now() - startedAt < maxDurationMs) {
    if (before === null) {
      const candidate = await slowFrameRatio(browser, path, 'reduce');
      runs += 1;
      if (candidate <= CALM_SLOW_RATIO) before = candidate;
      continue;
    }
    if (runs + 2 > MAX_RUNS || Date.now() - startedAt >= maxDurationMs) break;
    const moving = await slowFrameRatio(browser, path, 'no-preference');
    const after = await slowFrameRatio(browser, path, 'reduce');
    runs += 2;
    if (after <= CALM_SLOW_RATIO) {
      extra.push(moving - (before + after) / 2);
      before = after;
    } else {
      before = null;
    }
  }

  if (extra.length < rounds) {
    const elapsed = Date.now() - startedAt;
    throw new Error(
      `Could not collect ${rounds} calm rounds for ${path} (${extra.length}/${rounds} in ${runs} runs, ${elapsed}ms): ` +
        `either the machine is too busy or the page itself drops more than ${CALM_SLOW_RATIO * 100}% of frames even with reducedMotion: 'reduce'.`,
    );
  }
  return extra;
}

export function median(values: readonly number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
}
