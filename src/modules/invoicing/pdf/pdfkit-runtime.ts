import { createRequire } from 'node:module';
import type { GlyphChecker } from './layout';

export interface PdfKitStruct {
  add(child: PdfKitStruct): PdfKitStruct;
  end(): PdfKitStruct;
}

export interface PdfKitTextOptions {
  width?: number;
  align?: 'left' | 'center' | 'right';
  lineBreak?: boolean;
}

export interface PdfKitDocOptions {
  size: 'A4';
  margin: number;
  bufferPages: boolean;
  tagged: boolean;
  lang: string;
  displayTitle: boolean;
  pdfVersion: string;
  info: {
    Title: string;
    Author: string;
    Subject: string;
    Creator: string;
    Producer: string;
    CreationDate: Date;
    ModDate: Date;
  };
}

export interface PdfKitDoc {
  info: Record<string, unknown>;
  registerFont(name: string, src: string): PdfKitDoc;
  font(name: string): PdfKitDoc;
  fontSize(size: number): PdfKitDoc;
  fillColor(color: string): PdfKitDoc;
  strokeColor(color: string): PdfKitDoc;
  lineWidth(width: number): PdfKitDoc;
  roundedRect(x: number, y: number, w: number, h: number, r: number): PdfKitDoc;
  rect(x: number, y: number, w: number, h: number): PdfKitDoc;
  moveTo(x: number, y: number): PdfKitDoc;
  lineTo(x: number, y: number): PdfKitDoc;
  fill(): PdfKitDoc;
  stroke(): PdfKitDoc;
  save(): PdfKitDoc;
  restore(): PdfKitDoc;
  translate(x: number, y: number): PdfKitDoc;
  scale(factor: number): PdfKitDoc;
  widthOfString(text: string): number;
  text(text: string, x: number, y: number, options?: PdfKitTextOptions): PdfKitDoc;
  addPage(): PdfKitDoc;
  switchToPage(index: number): PdfKitDoc;
  bufferedPageRange(): { start: number; count: number };
  struct(
    tag: string,
    options?: { alt?: string; title?: string; scope?: string; lang?: string } | (() => void),
    content?: () => void,
  ): PdfKitStruct;
  addStructure(struct: PdfKitStruct): void;
  markContent(tag: string): PdfKitDoc;
  endMarkedContent(): PdfKitDoc;
  on(event: 'data', listener: (chunk: Uint8Array) => void): PdfKitDoc;
  on(event: 'end', listener: () => void): PdfKitDoc;
  on(event: 'error', listener: (error: unknown) => void): PdfKitDoc;
  end(): void;
}

export interface PdfKitRuntime {
  regularFontPath: string;
  boldFontPath: string;
  hasGlyph: GlyphChecker;
  createDocument(options: PdfKitDocOptions): PdfKitDoc;
}

type PdfKitConstructor = new (options: PdfKitDocOptions) => PdfKitDoc;
type FontkitFont = { hasGlyphForCodePoint(codePoint: number): boolean };
type FontkitModule = { openSync(path: string): FontkitFont };

const INSTALL_HINT =
  'npm.cmd install --save-exact pdfkit@0.21.0 @expo-google-fonts/noto-sans-jp@0.4.4';

export function loadDefaultPdfKitRuntime(): PdfKitRuntime {
  const req = createRequire(import.meta.url);
  try {
    const mod = req('pdfkit') as { default?: PdfKitConstructor } | PdfKitConstructor;
    const PdfDocument = typeof mod === 'function' ? mod : mod.default;
    if (!PdfDocument) {
      throw new Error('pdfkit constructor export not found');
    }
    const regularFontPath = req.resolve(
      '@expo-google-fonts/noto-sans-jp/400Regular/NotoSansJP_400Regular.ttf',
    );
    const boldFontPath = req.resolve(
      '@expo-google-fonts/noto-sans-jp/700Bold/NotoSansJP_700Bold.ttf',
    );
    const pdfkitPath = req.resolve('pdfkit');
    const pdfkitRequire = createRequire(pdfkitPath);
    const fontkit = pdfkitRequire('fontkit') as FontkitModule;
    const regularFont = fontkit.openSync(regularFontPath);
    return {
      regularFontPath,
      boldFontPath,
      hasGlyph: (codePoint: number) => regularFont.hasGlyphForCodePoint(codePoint),
      createDocument: (options) => new PdfDocument(options),
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `PDF dependencies are unavailable (${detail}). Install them with: ${INSTALL_HINT}`,
      { cause: error },
    );
  }
}
