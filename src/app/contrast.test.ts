import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';

const cssFiles = [
  'src/app/globals.css',
  'src/app/styles/tokens.css',
  'src/app/styles/base.css',
  'src/app/styles/header.css',
  'src/app/styles/header-popover.css',
  'src/app/styles/motion.css',
  'src/app/styles/motion-scenes.css',
  'src/app/styles/transitions.css',
  'src/app/styles/reduced-motion.css',
];

const css = cssFiles
  .map((file) => {
    const abs = path.resolve(process.cwd(), file);
    return existsSync(abs) ? readFileSync(abs, 'utf8') : '';
  })
  .join('\n');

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
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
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
  const colors = parseColorVars(extractBlock(css, /@theme\b/));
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
  for (const bg of ['paper', 'surface', 'mist'] as const) {
    for (const fg of ['ink', 'muted', 'turf'] as const) {
      const ratio = contrastRatio(colors[fg]!, colors[bg]!);
      expect(ratio, `${fg} on ${bg} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(7);
    }
  }
  for (const bg of ['paper', 'surface'] as const) {
    const ratio = contrastRatio(colors.finish!, colors[bg]!);
    expect(ratio, `finish on ${bg} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(7);
  }
  for (const bg of ['ink', 'turf'] as const) {
    const ratio = contrastRatio(colors.paper!, colors[bg]!);
    expect(ratio, `paper on ${bg} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(7);
  }
});

it('meets WCAG 1.4.11 and 2.4.13 3:1 for input borders and focus rings', () => {
  const colors = parseColorVars(extractBlock(css, /@theme\b/));
  for (const bg of ['paper', 'surface', 'mist'] as const) {
    for (const stroke of ['field', 'ink'] as const) {
      const ratio = contrastRatio(colors[stroke]!, colors[bg]!);
      expect(ratio, `${stroke} on ${bg} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(3);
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
      expect(ratio, `HC ${fg} on ${bg} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(7);
    }
    for (const stroke of ['field', 'ink', 'rule'] as const) {
      const ratio = contrastRatio(colors[stroke]!, colors[bg]!);
      expect(ratio, `HC ${stroke} on ${bg} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(3);
    }
  }
  for (const bg of ['ink', 'turf'] as const) {
    const ratio = contrastRatio(colors.paper!, colors[bg]!);
    expect(ratio, `HC paper on ${bg} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(7);
  }
});

function blendRgbOver(
  fg: [number, number, number],
  alpha: number,
  bg: [number, number, number],
): string {
  const ch = [0, 1, 2].map((i) => Math.round(fg[i]! * alpha + bg[i]! * (1 - alpha)));
  return `#${ch.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

it('keeps translucent sticky header at WCAG AAA 7:1 over darkest content underneath', () => {
  const headerBlock = extractBlock(css, /\.rr-site-header\s*\{/);
  const match = headerBlock.match(/background-color:\s*rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\/\s*([0-9.]+)\s*\)/);
  expect(match, 'sticky header must define translucent rgb(r g b / a) background').not.toBeNull();

  const [, r, g, b, a] = match!;
  const fg: [number, number, number] = [Number(r), Number(g), Number(b)];
  const alpha = Number(a);
  expect(alpha).toBeGreaterThanOrEqual(0.85);
  expect(alpha).toBeLessThan(1);

  const colors = parseColorVars(extractBlock(css, /@theme\b/));
  for (const underlying of ['#000000', colors.ink!, colors.turf!, colors.finish!] as const) {
    const effectiveBg = blendRgbOver(fg, alpha, hexToRgb(underlying));
    const ratio = contrastRatio(colors.ink!, effectiveBg);
    expect(
      ratio,
      `ink on header(${alpha}) over ${underlying} -> ${effectiveBg} = ${ratio.toFixed(2)}:1`,
    ).toBeGreaterThanOrEqual(7);
  }

  expect(css).toMatch(/prefers-reduced-transparency:\s*reduce/);
  expect(css).toMatch(/prefers-contrast:\s*more/);
  expect(css).toMatch(/html\[data-contrast=['"]high['"]\]\s+\.rr-site-header/);
  expect(css).toMatch(/scroll-padding-top:\s*var\(--rr-header-offset/);
});

it('loads the CSS files that were split off (M15)', () => {
  const globals = readFileSync(path.resolve(process.cwd(), 'src/app/globals.css'), 'utf8');
  expect(globals).toContain('./styles/header-popover.css');
  expect(globals).toContain('./styles/motion-scenes.css');
  const timelineTsx = readFileSync(path.resolve(process.cwd(), 'src/ui/timeline/timeline.tsx'), 'utf8');
  expect(timelineTsx).toContain('./timeline-motion.css');
});

it('applies print resets for header popover, and spotlight (H6)', () => {
  const headerCss = readFileSync(path.resolve(process.cwd(), 'src/app/styles/header.css'), 'utf8');
  const headerPrint = extractBlock(headerCss, /@media\s+print\b/);
  expect(headerPrint).toContain('backdrop-filter: none');
  expect(headerPrint).toContain('-webkit-backdrop-filter: none');
  expect(headerPrint).toMatch(/\.rr-lang-popover\s*\{[^}]*display:\s*none/);

  const motionScenesPath = path.resolve(process.cwd(), 'src/app/styles/motion-scenes.css');
  expect(existsSync(motionScenesPath), 'motion-scenes.css must exist').toBe(true);
  const motionScenesPrint = extractBlock(readFileSync(motionScenesPath, 'utf8'), /@media\s+print\b/);
  expect(motionScenesPrint).toMatch(/\.rr-course-scene-stage\s*\{[^}]*animation:\s*none\s*!important/);
  expect(motionScenesPrint).toMatch(/\.rr-course-scene-stage\s*\{[^}]*transform:\s*none\s*!important/);
  expect(motionScenesPrint).toMatch(/\.rr-course-scene-stage\s*\{[^}]*will-change:\s*auto\s*!important/);

  const spotlight = readFileSync(path.resolve(process.cwd(), 'src/ui/home/history-spotlight.tsx'), 'utf8');
  expect(spotlight).toContain('print:static');
});

it('unsticks header on short viewports (L8) and fixes forced-colors nav borders (L9)', () => {
  const headerCss = readFileSync(path.resolve(process.cwd(), 'src/app/styles/header.css'), 'utf8');
  expect(headerCss).toMatch(/@media\s*\(\s*max-height:\s*400px\s*\)/);
  const forcedColors = extractBlock(headerCss, /@media\s*\(\s*forced-colors:\s*active\s*\)/);
  expect(forcedColors).toMatch(/\.rr-desktop-nav\s+a:not\(\[aria-current=['"]page['"]\]\)\s*\{[^}]*border-bottom-color:\s*Canvas/);
  expect(forcedColors).toMatch(/\.rr-desktop-nav\s+a\[aria-current=['"]page['"]\]\s*\{[^}]*border-bottom-color:\s*Highlight/);

  const headerNav = readFileSync(path.resolve(process.cwd(), 'src/ui/header-nav.tsx'), 'utf8');
  expect(headerNav).not.toContain('border-t-2');
  expect(headerNav).toContain('pt-[2px]');
});

it('counts /* inside CSS strings as effective lines in check-css-lines.mjs (C25)', () => {
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'rr-css-lines-'));
  try {
    const srcDir = path.join(tempRoot, 'src');
    mkdirSync(srcDir, { recursive: true });
    const lines = [
      '.marker-start::before { content: "/*"; }',
      ...Array.from({ length: 260 }, (_, idx) => `.rule-${idx + 1} { color: red; }`),
      '.marker-end::after { content: "*/"; }',
    ];
    writeFileSync(path.join(srcDir, 'string-comment.css'), `${lines.join('\n')}\n`, 'utf8');
    const scriptPath = path.resolve(process.cwd(), 'scripts/check-css-lines.mjs');
    const result = spawnSync(process.execPath, [scriptPath], {
      cwd: tempRoot,
      encoding: 'utf8',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('262 effective lines');
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

it('keeps line breaks around comments and ignores escaped quotes in check-css-lines.mjs (SRV-4)', () => {
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'rr-css-lines-'));
  try {
    mkdirSync(path.join(tempRoot, 'src'), { recursive: true });
    const css = [
      '.a { color: red; } /* first',
      'second */ .b { color: red; }',
      ".it\\'s { color: red; }",
      '/* five',
      'comment',
      'lines */',
      ...Array.from({ length: 248 }, (_, idx) => `.rule-${idx} { color: red; }`),
    ].join('\n');
    writeFileSync(path.join(tempRoot, 'src/mixed.css'), css, 'utf8');
    const result = spawnSync(process.execPath, [path.resolve(process.cwd(), 'scripts/check-css-lines.mjs')], {
      cwd: tempRoot,
      encoding: 'utf8',
    });
    expect(result.stderr).toContain('251 effective lines');
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

it('uses 3:1 border-field on controls at rest and truncates the mobile header logo (F14, F26)', () => {
  const controlFiles = [
    'src/ui/locale-switch.tsx',
    'src/ui/seats/stand-compare.tsx',
    'src/ui/seats/no-js-seat-form.tsx',
  ];
  for (const rel of controlFiles) {
    const src = readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    expect(src, `${rel} should not use low-contrast border-rule on control`).not.toContain('border border-rule');
    expect(src, `${rel} should use border-field`).toContain('border-field');
  }
  const siteHeader = readFileSync(path.resolve(process.cwd(), 'src/ui/site-header.tsx'), 'utf8');
  expect(siteHeader).toContain('overflow-hidden');
  expect(siteHeader).toContain('truncate');
});
