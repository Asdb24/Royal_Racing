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

/** A run without motion that drops more frames than this was disturbed by another program. */
const CALM_SLOW_RATIO = 0.05;
const MAX_RUNS = 41;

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
 * Each run with motion sits between two runs without it. When either of those drops frames too, the
 * machine was busy and the round says nothing about the page, so it is measured again.
 */
export async function motionCostPerRound(browser: Browser, path: string, rounds = 5): Promise<number[]> {
  const extra: number[] = [];
  let before = await slowFrameRatio(browser, path, 'reduce');
  for (let runs = 1; runs + 2 <= MAX_RUNS && extra.length < rounds; runs += 2) {
    const moving = await slowFrameRatio(browser, path, 'no-preference');
    const after = await slowFrameRatio(browser, path, 'reduce');
    if (Math.max(before, after) <= CALM_SLOW_RATIO) extra.push(moving - (before + after) / 2);
    before = after;
  }
  if (extra.length < rounds) {
    throw new Error(`Machine too busy to measure ${path}: ${extra.length} of ${rounds} calm rounds`);
  }
  return extra;
}

export function median(values: readonly number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
}
