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

/**
 * Share of slow frames that motion adds to a full scroll under a 4x CPU throttle, one value per round.
 * A busy machine drops frames by itself, so each run with motion is paired with one without.
 */
export async function motionCostPerRound(browser: Browser, path: string, rounds = 5): Promise<number[]> {
  const slowRatio = async (reducedMotion: 'reduce' | 'no-preference') => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion });
    const page = await context.newPage();
    await page.goto(path, { waitUntil: 'networkidle' });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.waitForTimeout(250);
    const maxY = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    const { ratio } = await measureScrollFrames(page, 0, maxY);
    await context.close();
    return ratio;
  };
  const extra: number[] = [];
  for (let round = 0; round < rounds; round += 1) {
    const still = await slowRatio('reduce');
    extra.push((await slowRatio('no-preference')) - still);
  }
  return extra;
}

export function median(values: readonly number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
}
