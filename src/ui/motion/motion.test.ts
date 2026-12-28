import { readFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  MAX_PARALLAX_PX,
  MAX_SCROLL_SCENE_VH,
  MAX_STAGGER_ITEMS,
  clampParallaxOffset,
  clampScrollSceneHeight,
  clampStaggerIndex,
  computeScrollProgress,
  formatCountUpValue,
  joinHeadingLines,
  resolveActiveStep,
} from './motion-math';

describe('motion-math', () => {
  it('clamps ScrollScene height between 140vh and 250vh', () => {
    expect(MAX_SCROLL_SCENE_VH).toBe(250);
    expect(clampScrollSceneHeight(undefined)).toBe(220);
    expect(clampScrollSceneHeight(80)).toBe(140);
    expect(clampScrollSceneHeight(200)).toBe(200);
    expect(clampScrollSceneHeight(400)).toBe(250);
    expect(clampScrollSceneHeight(Number.NaN)).toBe(220);
  });

  it('computes scroll progress symmetrically between 0 and 1', () => {
    expect(computeScrollProgress(0, 2000, 1000)).toBe(0);
    expect(computeScrollProgress(-500, 2000, 1000)).toBe(0.5);
    expect(computeScrollProgress(-1000, 2000, 1000)).toBe(1);
    expect(computeScrollProgress(200, 2000, 1000)).toBe(0);
    expect(computeScrollProgress(-1500, 2000, 1000)).toBe(1);
    // Degenerate height when scene fits inside viewport
    expect(computeScrollProgress(0, 800, 1000)).toBe(1);
  });

  it('resolves discrete active step cleanly forward and backward', () => {
    expect(resolveActiveStep(0, 4)).toBe(-1);
    expect(resolveActiveStep(0.18, 4)).toBe(-1);
    expect(resolveActiveStep(0.22, 4)).toBe(0);
    expect(resolveActiveStep(0.45, 4)).toBe(1);
    expect(resolveActiveStep(0.68, 4)).toBe(2);
    expect(resolveActiveStep(0.95, 4)).toBe(3);
    expect(resolveActiveStep(1, 4)).toBe(3);
    // Reverse symmetry check
    expect(resolveActiveStep(0.45, 4)).toBe(1);
    expect(resolveActiveStep(0.1, 4)).toBe(-1);
    expect(resolveActiveStep(0.5, 0)).toBe(-1);
  });

  it('clamps Parallax offset strictly to [-40, 40]', () => {
    expect(MAX_PARALLAX_PX).toBe(40);
    expect(clampParallaxOffset(undefined)).toBe(24);
    expect(clampParallaxOffset(28)).toBe(28);
    expect(clampParallaxOffset(120)).toBe(40);
    expect(clampParallaxOffset(-120)).toBe(-40);
    expect(clampParallaxOffset(-18)).toBe(-18);
  });

  it('caps stagger index at 6 items (0..5)', () => {
    expect(MAX_STAGGER_ITEMS).toBe(6);
    expect(clampStaggerIndex(-2)).toBe(0);
    expect(clampStaggerIndex(0)).toBe(0);
    expect(clampStaggerIndex(3)).toBe(3);
    expect(clampStaggerIndex(5)).toBe(5);
    expect(clampStaggerIndex(12)).toBe(5);
  });
});

describe('motion text and number formatting', () => {
  it('joins SplitHeading lines naturally for EN, VI, and JA', () => {
    expect(joinHeadingLines(['Major race days,', 'drawn from above.'])).toBe(
      'Major race days, drawn from above.',
    );
    expect(joinHeadingLines(['Những ngày đua lớn,', 'nhìn từ trên cao.'])).toBe(
      'Những ngày đua lớn, nhìn từ trên cao.',
    );
    expect(joinHeadingLines(['主要レースの日程を、', '俯瞰でひらく。'])).toBe(
      '主要レースの日程を、俯瞰でひらく。',
    );
    expect(joinHeadingLines(['日本ダービー', '東京競馬場'])).toBe(
      '日本ダービー東京競馬場',
    );
  });

  it('formats CountUp values for years and localized numbers', () => {
    expect(formatCountUpValue(1933, 'en', 'year')).toBe('1933');
    expect(formatCountUpValue(1933, 'ja', 'year')).toBe('1933');
    expect(formatCountUpValue(1933, 'vi', 'year')).toBe('1933');
    expect(formatCountUpValue(2400, 'en', 'number', '', ' m')).toBe('2,400 m');
    expect(formatCountUpValue(2400, 'ja', 'number', '', 'm')).toBe('2,400m');
    expect(formatCountUpValue(2400, 'vi', 'number', '', ' m')).toBe('2.400 m');
    expect(formatCountUpValue(196517, 'en', 'number')).toBe('196,517');
  });
});

describe('motion client JS budget', () => {
  it('keeps client motion runtime + components under 3.5 KB gzipped', () => {
    const clientFiles = [
      'motion-pref.ts',
      'shared-observer.ts',
      'motion-runtime.tsx',
      'count-up.tsx',
      'scroll-scene.tsx',
      'course-scroll-scene.tsx',
    ];

    const compiled = clientFiles
      .map((file) => {
        const fullPath = path.resolve(process.cwd(), 'src/ui/motion', file);
        const source = readFileSync(fullPath, 'utf8');
        const result = ts.transpileModule(source, {
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            jsx: ts.JsxEmit.ReactJSX,
            removeComments: true,
          },
          fileName: file,
        });
        return result.outputText.replace(/\s+/g, ' ').trim();
      })
      .join('\n');

    // 3.5 KB: watching for blocks added by client navigation costs about 150 bytes.
    const gzipBytes = gzipSync(Buffer.from(compiled, 'utf8')).byteLength;
    expect(gzipBytes, `Client motion JS gzipped size is ${gzipBytes} bytes`).toBeLessThan(3584);
  });
});
