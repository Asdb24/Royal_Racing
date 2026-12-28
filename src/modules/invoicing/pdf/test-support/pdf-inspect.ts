import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { expect } from 'vitest';
import { A4_PAGE } from '../text-wrap';

export interface PdfTextItemBox {
  str: string;
  fontSize: number;
  x0: number;
  x1: number;
  baselineY: number;
  yBottom: number;
  yTop: number;
}

export interface PdfLinkInfo {
  url: string;
  rect: number[];
}

export interface PdfPageInspection {
  pageNumber: number;
  textItems: PdfTextItemBox[];
  fullText: string;
  links: PdfLinkInfo[];
  structRoles: string[];
}

export interface PdfInspection {
  pageCount: number;
  language: string | null;
  title: string | null;
  marked: boolean;
  hasColumnScope: boolean;
  hasAltText: boolean;
  fullText: string;
  pages: PdfPageInspection[];
  allLinks: PdfLinkInfo[];
  allStructRoles: string[];
}

interface RawStructNode {
  role?: string;
  children?: RawStructNode[];
}

function collectStructRoles(node: RawStructNode | null | undefined, out: string[]): void {
  if (!node) return;
  if (typeof node.role === 'string') out.push(node.role);
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      collectStructRoles(child, out);
    }
  }
}

async function inspectPage(
  doc: pdfjs.PDFDocumentProxy,
  pageNumber: number,
): Promise<PdfPageInspection> {
  const page = await doc.getPage(pageNumber);
  const tc = await page.getTextContent();
  const textItems: PdfTextItemBox[] = [];
  for (const raw of tc.items) {
    if (!('str' in raw) || raw.str.trim().length === 0) continue;
    const fontSize = Math.hypot(raw.transform[0], raw.transform[1]);
    const x0 = raw.transform[4];
    const baselineY = raw.transform[5];
    textItems.push({
      str: raw.str,
      fontSize,
      x0,
      x1: x0 + raw.width,
      baselineY,
      yBottom: baselineY - fontSize * 0.22,
      yTop: baselineY + fontSize * 0.92,
    });
  }
  const annots = await page.getAnnotations();
  const links: PdfLinkInfo[] = annots
    .filter((a) => a.subtype === 'Link' && typeof a.url === 'string')
    .map((a) => ({ url: a.url as string, rect: Array.from(a.rect ?? []) }));
  const tree = (await page.getStructTree()) as RawStructNode | null;
  const structRoles: string[] = [];
  collectStructRoles(tree, structRoles);
  return {
    pageNumber,
    textItems,
    fullText: textItems.map((i) => i.str).join('\n'),
    links,
    structRoles,
  };
}

function isMarked(markInfo: unknown): boolean {
  if (markInfo instanceof Map) {
    return markInfo.get('Marked') === true;
  }
  if (markInfo && typeof markInfo === 'object' && 'Marked' in markInfo) {
    return (markInfo as { Marked?: unknown }).Marked === true;
  }
  return false;
}

export async function inspectPdf(pdfBytes: Uint8Array): Promise<PdfInspection> {
  const rawLatin1 = Buffer.from(pdfBytes).toString('latin1');
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(pdfBytes),
    useSystemFonts: false,
    verbosity: 0,
  });
  const doc = await loadingTask.promise;
  try {
    const meta = await doc.getMetadata();
    const info = (meta.info ?? {}) as Record<string, unknown>;
    const markInfo = await doc.getMarkInfo();
    const pages: PdfPageInspection[] = [];
    for (let p = 1; p <= doc.numPages; p += 1) {
      pages.push(await inspectPage(doc, p));
    }
    return {
      pageCount: doc.numPages,
      language: typeof info.Language === 'string' ? info.Language : null,
      title: typeof info.Title === 'string' ? info.Title : null,
      marked: isMarked(markInfo),
      hasColumnScope: rawLatin1.includes('/Scope /Column'),
      hasAltText: rawLatin1.includes('/Alt '),
      fullText: pages.map((p) => p.fullText).join('\n'),
      pages,
      allLinks: pages.flatMap((p) => p.links),
      allStructRoles: pages.flatMap((p) => p.structRoles),
    };
  } finally {
    await loadingTask.destroy();
  }
}

export function assertPdfGeometryAndQuality(inspected: PdfInspection): void {
  expect(inspected.fullText).not.toMatch(/[\u2013\u2014]/);

  for (const page of inspected.pages) {
    for (const item of page.textItems) {
      expect(
        item.fontSize,
        `Page ${page.pageNumber} "${item.str}" font size ${item.fontSize.toFixed(2)}pt < 9pt`,
      ).toBeGreaterThanOrEqual(8.99);
      expect(
        item.x0,
        `Page ${page.pageNumber} "${item.str}" left edge ${item.x0.toFixed(1)} < margin`,
      ).toBeGreaterThanOrEqual(A4_PAGE.margin - 1.5);
      expect(
        item.x1,
        `Page ${page.pageNumber} "${item.str}" right edge ${item.x1.toFixed(1)} > right margin`,
      ).toBeLessThanOrEqual(A4_PAGE.width - A4_PAGE.margin + 1.5);
      expect(
        item.yBottom,
        `Page ${page.pageNumber} "${item.str}" bottom ${item.yBottom.toFixed(1)} < bottom margin`,
      ).toBeGreaterThanOrEqual(A4_PAGE.margin - 3);
      expect(
        item.yTop,
        `Page ${page.pageNumber} "${item.str}" top ${item.yTop.toFixed(1)} > top margin`,
      ).toBeLessThanOrEqual(A4_PAGE.height - A4_PAGE.margin + 2);
    }

    for (let i = 0; i < page.textItems.length; i += 1) {
      const a = page.textItems[i]!;
      for (let j = i + 1; j < page.textItems.length; j += 1) {
        const b = page.textItems[j]!;
        const xOverlap = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
        const yOverlap = Math.min(a.yTop, b.yTop) - Math.max(a.yBottom, b.yBottom);
        expect(
          xOverlap > 0.5 && yOverlap > 0.5,
          `Page ${page.pageNumber} overlap between "${a.str}" and "${b.str}" (dx=${xOverlap.toFixed(1)}, dy=${yOverlap.toFixed(1)})`,
        ).toBe(false);
      }
    }
  }
}

export function assertPdfAccessibility(
  inspected: PdfInspection,
  expectedLang: string,
): void {
  expect(inspected.marked).toBe(true);
  expect(inspected.hasColumnScope).toBe(true);
  expect(inspected.hasAltText).toBe(true);
  expect(inspected.language).toBe(expectedLang);
  expect(inspected.title).toBeTruthy();
  for (const role of ['Document', 'H1', 'H2', 'P', 'Table', 'TH', 'TD', 'Figure']) {
    expect(inspected.allStructRoles).toContain(role);
  }
}
