import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const cssPath = path.resolve(process.cwd(), 'src/app/globals.css');
const css = readFileSync(cssPath, 'utf8');

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  const n = Number.parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function relativeLuminance(hex: string): number {
  const linear = hexToRgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function extractBlock(source: string, selectorPattern: RegExp): string {
  const match = selectorPattern.exec(source);
  if (!match) {
    throw new Error(`Missing CSS block matching ${selectorPattern}`);
  }
  const start = source.indexOf('{', match.index);
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start + 1, i);
    }
  }
  throw new Error(`Unclosed CSS block matching ${selectorPattern}`);
}

function parseColorVars(block: string): Record<string, string> {
  const vars: Record<string, string> = {};
  const re = /--color-([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\s*;/g;
  for (const m of block.matchAll(re)) {
    const key = m[1];
    const value = m[2];
    if (key && value) vars[key] = value.toUpperCase();
  }
  return vars;
}

describe('globals.css one-ink tokens and WCAG 2.2 AAA contrast', () => {
  it('removes all legacy color tokens and hex codes', () => {
    const forbidden = [
      '--color-page',
      '--color-line',
      '--color-pick',
      '--color-dirt',
      '#24704A',
      '#EDF4F8',
      '#B9CFD9',
      '#FFC93C',
      '#B08257',
      '#E5383B',
    ];
    for (const token of forbidden) {
      expect(css.toUpperCase()).not.toContain(token.toUpperCase());
    }
  });

  it('defines all roadmap color and motion tokens', () => {
    const themeBlock = extractBlock(css, /@theme\b/);
    const colors = parseColorVars(themeBlock);
    expect(colors).toEqual({
      paper: '#FAFAF7',
      surface: '#FFFFFF',
      mist: '#EFF2EC',
      turf: '#14553A',
      ink: '#0D3323',
      muted: '#3F5249',
      field: '#6F8077',
      rule: '#D8DED8',
      finish: '#9E1B1E',
    });

    expect(css).toMatch(/--motion-fast:\s*160ms;/);
    expect(css).toMatch(/--motion-base:\s*320ms;/);
    expect(css).toMatch(/--motion-page:\s*480ms;/);
    expect(css).toMatch(/--ease-rail:\s*cubic-bezier\(\.22,\s*1,\s*\.36,\s*1\);/);
  });

  it('meets WCAG 2.2 AAA 7:1 for every text/background pair in default theme', () => {
    const colors = parseColorVars(extractBlock(css, /@theme\b/));
    const backgrounds = ['paper', 'surface', 'mist'] as const;
    const textColors = ['ink', 'muted', 'turf'] as const;

    for (const bg of backgrounds) {
      const bgHex = colors[bg];
      expect(bgHex).toBeDefined();
      for (const fg of textColors) {
        const fgHex = colors[fg];
        expect(fgHex).toBeDefined();
        const ratio = contrastRatio(fgHex!, bgHex!);
        expect(ratio, `${fg} (${fgHex}) on ${bg} (${bgHex}) = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(7);
      }
    }

    // finish text is used on paper and surface (and high-contrast surfaces)
    for (const bg of ['paper', 'surface'] as const) {
      const ratio = contrastRatio(colors.finish!, colors[bg]!);
      expect(ratio, `finish (${colors.finish}) on ${bg} (${colors[bg]}) = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(7);
    }

    // Inverted button / skip link text
    for (const bg of ['ink', 'turf'] as const) {
      const ratio = contrastRatio(colors.paper!, colors[bg]!);
      expect(ratio, `paper (${colors.paper}) on ${bg} (${colors[bg]}) = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(7);
    }
  });

  it('meets WCAG 1.4.11 and 2.4.13 3:1 for input borders and focus rings', () => {
    const colors = parseColorVars(extractBlock(css, /@theme\b/));
    for (const bg of ['paper', 'surface', 'mist'] as const) {
      for (const stroke of ['field', 'ink'] as const) {
        const ratio = contrastRatio(colors[stroke]!, colors[bg]!);
        expect(ratio, `${stroke} (${colors[stroke]}) on ${bg} (${colors[bg]}) = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('meets AAA 7:1 text and 3:1 UI contrast in high-contrast mode', () => {
    const baseColors = parseColorVars(extractBlock(css, /@theme\b/));
    const hcOverrides = parseColorVars(extractBlock(css, /html\[data-contrast=['"]high['"]\]/));
    const colors = { ...baseColors, ...hcOverrides };

    for (const bg of ['paper', 'surface', 'mist'] as const) {
      for (const fg of ['ink', 'muted', 'turf', 'finish'] as const) {
        const ratio = contrastRatio(colors[fg]!, colors[bg]!);
        expect(ratio, `HC ${fg} (${colors[fg]}) on ${bg} (${colors[bg]}) = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(7);
      }
      for (const stroke of ['field', 'ink', 'rule'] as const) {
        const ratio = contrastRatio(colors[stroke]!, colors[bg]!);
        expect(ratio, `HC ${stroke} (${colors[stroke]}) on ${bg} (${colors[bg]}) = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(3);
      }
    }

    for (const bg of ['ink', 'turf'] as const) {
      const ratio = contrastRatio(colors.paper!, colors[bg]!);
      expect(ratio, `HC paper on ${bg} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(7);
    }
  });
});
