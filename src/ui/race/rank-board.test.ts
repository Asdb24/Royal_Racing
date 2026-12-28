import { describe, expect, it } from 'vitest';
import { RUNNER_COLORS } from '@/race-sim';
import { resolveRankTileColors } from './rank-board';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const n = Number.parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('RankBoard tile contrast', () => {
  it('ensures red and green white-text tiles reach WCAG AAA 7:1 in US and JP palettes', () => {
    const checked = [
      resolveRankTileColors(RUNNER_COLORS.US[0]!), // US #1 red
      resolveRankTileColors(RUNNER_COLORS.US[4]!), // US #5 green
      resolveRankTileColors(RUNNER_COLORS.JP[2]!), // JP #3 red
      resolveRankTileColors(RUNNER_COLORS.JP[5]!), // JP #6 green
    ];

    for (const [bg, fg] of checked) {
      const ratio = contrastRatio(fg, bg);
      expect(ratio, `${fg} on ${bg} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(7);
    }
  });

  it('preserves high-contrast blue, yellow, black, orange, and pink tiles unchanged', () => {
    expect(resolveRankTileColors(RUNNER_COLORS.US[1]!)).toEqual(RUNNER_COLORS.US[1]);
    expect(resolveRankTileColors(RUNNER_COLORS.US[2]!)).toEqual(RUNNER_COLORS.US[2]);
    expect(resolveRankTileColors(RUNNER_COLORS.US[3]!)).toEqual(RUNNER_COLORS.US[3]);
    expect(resolveRankTileColors(RUNNER_COLORS.US[5]!)).toEqual(RUNNER_COLORS.US[5]);
  });
});
