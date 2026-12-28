import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import type { GlyphChecker } from './text-wrap';

export interface InvoiceFontPaths {
  regular: string;
  bold: string;
}

export interface PdfKitRuntime {
  regularFontPath: string;
  boldFontPath: string;
  hasGlyph: GlyphChecker;
  createDocument(options: PDFKit.PDFDocumentOptions): PDFKit.PDFDocument;
}

export type InvoiceStructOptions = PDFKit.Mixins.StructureElementOptions & {
  scope?: 'Column' | 'Row' | 'Both';
};

type FontkitFont = { hasGlyphForCodePoint(codePoint: number): boolean };
type FontkitModule = { openSync(fontPath: string): FontkitFont };
type NodeModuleBuiltin = { createRequire(filename: string): NodeRequire };

const REGULAR_FONT_FILE = 'NotoSansJP_400Regular.ttf';
const BOLD_FONT_FILE = 'NotoSansJP_700Bold.ttf';
const REGULAR_FONT_SPEC = `@expo-google-fonts/noto-sans-jp/400Regular/${REGULAR_FONT_FILE}`;
const BOLD_FONT_SPEC = `@expo-google-fonts/noto-sans-jp/700Bold/${BOLD_FONT_FILE}`;

const glyphCheckerCache = new Map<string, GlyphChecker>();

function nodeRequire(fromPath?: string): NodeRequire {
  const mod = process.getBuiltinModule?.('node:module') as NodeModuleBuiltin | undefined;
  if (!mod) {
    throw new Error('Node builtin module loader is unavailable.');
  }
  return mod.createRequire(fromPath ?? path.join(process.cwd(), 'package.json'));
}

export function resolveInvoiceFontPaths(fontDir?: string): InvoiceFontPaths {
  const req = fontDir ? null : nodeRequire();
  const regular = fontDir ? path.join(fontDir, REGULAR_FONT_FILE) : req!.resolve(REGULAR_FONT_SPEC);
  const bold = fontDir ? path.join(fontDir, BOLD_FONT_FILE) : req!.resolve(BOLD_FONT_SPEC);

  if (!fs.existsSync(regular)) {
    throw new Error(`Missing invoice regular font file: ${regular}`);
  }
  if (!fs.existsSync(bold)) {
    throw new Error(`Missing invoice bold font file: ${bold}`);
  }
  return { regular, bold };
}

function getGlyphChecker(regularFontPath: string): GlyphChecker {
  const cached = glyphCheckerCache.get(regularFontPath);
  if (cached) return cached;

  const pdfkitPath = nodeRequire().resolve('pdfkit');
  const fontkit = nodeRequire(pdfkitPath)('fontkit') as FontkitModule;
  const font = fontkit.openSync(regularFontPath);
  const checker: GlyphChecker = (codePoint: number) => font.hasGlyphForCodePoint(codePoint);
  glyphCheckerCache.set(regularFontPath, checker);
  return checker;
}

export function loadDefaultPdfKitRuntime(fontDir?: string): PdfKitRuntime {
  const fonts = resolveInvoiceFontPaths(fontDir);
  return {
    regularFontPath: fonts.regular,
    boldFontPath: fonts.bold,
    hasGlyph: getGlyphChecker(fonts.regular),
    createDocument: (options) => new PDFDocument(options),
  };
}
