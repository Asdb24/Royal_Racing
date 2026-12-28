import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadDefaultPdfKitRuntime, resolveInvoiceFontPaths } from './pdfkit-runtime';

describe('pdfkit-runtime', () => {
  it('resolves Noto Sans JP font files and checks ASCII, Japanese, and Vietnamese glyphs', () => {
    const fonts = resolveInvoiceFontPaths();
    expect(fs.existsSync(fonts.regular)).toBe(true);
    expect(fs.existsSync(fonts.bold)).toBe(true);

    const runtime = loadDefaultPdfKitRuntime();
    expect(runtime.hasGlyph('A'.codePointAt(0)!)).toBe(true);
    expect(runtime.hasGlyph('東'.codePointAt(0)!)).toBe(true);
    expect(runtime.hasGlyph('ệ'.codePointAt(0)!)).toBe(true);
  });

  it('avoids static createRequire(import.meta.url) so webpack does not rewrite lookups to webpackEmptyContext', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'src/modules/invoicing/pdf/pdfkit-runtime.ts'),
      'utf8',
    );
    expect(source).not.toMatch(/createRequire\s*\(\s*import\.meta\.url\s*\)/);
  });
});
