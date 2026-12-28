import { parseInvoice, type Invoice, type Locale } from '../snapshot';
import { buildInvoiceVerifyUrl } from '../verify';
import { addTextStruct, drawQrCode, fitLeftText, fitRightText } from './draw-graphics';
import { BCP47_LANG, INVOICE_LABELS, formatDocumentTitle } from './labels';
import {
  A4_PAGE,
  INVOICE_PALETTE,
  TABLE_COLUMNS,
  planInvoiceLayout,
  type InvoiceLayoutPlan,
  type PlannedPage,
  type PlannedSummary,
  type TableColumns,
} from './layout';
import { loadDefaultPdfKitRuntime, type PdfKitRuntime } from './pdfkit-runtime';
import { FONT_BOLD, FONT_REGULAR, renderHeader, renderMetaColumns, renderReasonBlock } from './render-header';

export interface RenderInvoicePdfOptions {
  verifyBaseUrl: string;
  verifySecret: string;
  runtime?: PdfKitRuntime;
}

function renderTable(
  doc: PDFKit.PDFDocument,
  root: PDFKit.PDFStructureElement,
  page: PlannedPage,
  cols: TableColumns,
  locale: Locale,
): void {
  const labels = INVOICE_LABELS[locale];
  const table = doc.struct('Table');
  root.add(table);
  const thead = doc.struct('THead');
  table.add(thead);
  const y = page.tableHeaderY;
  doc.markContent('Artifact');
  doc.fillColor(INVOICE_PALETTE.mist).rect(A4_PAGE.margin, y, A4_PAGE.contentWidth, 28).fill();
  doc.endMarkedContent();
  doc.font(FONT_BOLD).fontSize(9.5).fillColor(INVOICE_PALETTE.ink);
  const headRow = doc.struct('TR');
  thead.add(headRow);
  addTextStruct(doc, headRow, 'TH', () => doc.text(labels.colDescription, cols.descX, y + 7, { width: cols.descW, lineBreak: false }), { scope: 'Column' });
  addTextStruct(doc, headRow, 'TH', () => fitRightText(doc, labels.colUnitPrice, FONT_BOLD, 9.5, cols.unitX, y + 7, cols.unitW), { scope: 'Column' });
  addTextStruct(doc, headRow, 'TH', () => fitRightText(doc, labels.colQuantity, FONT_BOLD, 9.5, cols.qtyX, y + 7, cols.qtyW), { scope: 'Column' });
  addTextStruct(doc, headRow, 'TH', () => fitRightText(doc, labels.colAmount, FONT_BOLD, 9.5, cols.amountX, y + 7, cols.amountW), { scope: 'Column' });
  headRow.end();
  thead.end();

  const tbody = doc.struct('TBody');
  table.add(tbody);
  for (const row of page.rows) {
    const tr = doc.struct('TR');
    tbody.add(tr);
    addTextStruct(doc, tr, 'TD', () => {
      doc.font(FONT_BOLD).fontSize(10.5).fillColor(INVOICE_PALETTE.ink);
      row.titleLines.forEach((line, i) => doc.text(line, cols.descX, row.y + 9 + i * 15.5, { width: cols.descW, lineBreak: false }));
      doc.font(FONT_REGULAR).fontSize(9.5).fillColor(INVOICE_PALETTE.muted);
      const subStart = row.y + 9 + row.titleLines.length * 15.5 + 2;
      row.subtitleLines.forEach((line, i) => doc.text(line, cols.descX, subStart + i * 14, { width: cols.descW, lineBreak: false }));
    });
    addTextStruct(doc, tr, 'TD', () => fitRightText(doc, row.unitText, FONT_REGULAR, 10.5, cols.unitX, row.y + 9, cols.unitW));
    addTextStruct(doc, tr, 'TD', () => fitRightText(doc, row.qtyText, FONT_REGULAR, 10.5, cols.qtyX, row.y + 9, cols.qtyW));
    addTextStruct(doc, tr, 'TD', () => fitRightText(doc, row.amountText, FONT_REGULAR, 10.5, cols.amountX, row.y + 9, cols.amountW));
    doc.markContent('Artifact');
    doc.strokeColor(INVOICE_PALETTE.rule).lineWidth(0.75).moveTo(A4_PAGE.margin, row.y + row.height).lineTo(A4_PAGE.margin + A4_PAGE.contentWidth, row.y + row.height).stroke();
    doc.endMarkedContent();
    tr.end();
  }
  tbody.end();
  table.end();
}

function renderSummary(
  doc: PDFKit.PDFDocument,
  root: PDFKit.PDFStructureElement,
  summary: PlannedSummary,
  cols: TableColumns,
  verifyUrl: string,
  locale: Locale,
): void {
  const labels = INVOICE_LABELS[locale];
  const sect = doc.struct('Sect');
  root.add(sect);
  addTextStruct(doc, sect, 'H2', () => doc.font(FONT_BOLD).fontSize(9.5).fillColor(INVOICE_PALETTE.turf).text(labels.refundPolicyHeading, A4_PAGE.margin, summary.topY, { width: TABLE_COLUMNS.descW, lineBreak: false }));
  addTextStruct(doc, sect, 'P', () => {
    doc.font(FONT_REGULAR).fontSize(9.5).fillColor(INVOICE_PALETTE.muted);
    summary.policyLines.forEach((line, i) => doc.text(line, A4_PAGE.margin, summary.topY + 18 + i * 14.5, { width: TABLE_COLUMNS.descW, lineBreak: false }));
  });
  const labelX = A4_PAGE.margin + 278;
  const valX = cols.amountX;
  const valW = cols.amountW;
  const labelW = Math.max(96, valX - 8 - labelX);
  addTextStruct(doc, sect, 'P', () => {
    fitLeftText(doc, summary.subtotalLabel, FONT_REGULAR, 10.5, labelX, summary.topY, labelW, INVOICE_PALETTE.muted);
    fitRightText(doc, summary.subtotalValue, FONT_REGULAR, 10.5, valX, summary.topY, valW);
    fitLeftText(doc, summary.taxLabel, FONT_REGULAR, 10.5, labelX, summary.topY + 20, labelW, INVOICE_PALETTE.muted);
    fitRightText(doc, summary.taxValue, FONT_REGULAR, 10.5, valX, summary.topY + 20, valW);
  });
  doc.markContent('Artifact');
  doc.strokeColor(INVOICE_PALETTE.ink).lineWidth(1.2).moveTo(labelX, summary.topY + 42).lineTo(A4_PAGE.margin + A4_PAGE.contentWidth, summary.topY + 42).stroke();
  doc.endMarkedContent();
  addTextStruct(doc, sect, 'P', () => {
    fitLeftText(doc, summary.totalLabel, FONT_BOLD, 13, labelX, summary.topY + 52, labelW);
    fitRightText(doc, summary.totalValue, FONT_BOLD, 13, valX, summary.topY + 52, valW);
    fitLeftText(doc, summary.paidLabel, FONT_REGULAR, 10.5, labelX, summary.topY + 78, labelW, INVOICE_PALETTE.muted);
    fitRightText(doc, summary.paidValue, FONT_REGULAR, 10.5, valX, summary.topY + 78, valW);
  });
  doc.markContent('Artifact');
  doc.strokeColor(INVOICE_PALETTE.rule).lineWidth(0.75).moveTo(A4_PAGE.margin, summary.verifyDividerY).lineTo(A4_PAGE.margin + A4_PAGE.contentWidth, summary.verifyDividerY).stroke();
  doc.endMarkedContent();
  sect.add(doc.struct('Figure', { alt: labels.qrAlt }, () => drawQrCode(doc, verifyUrl, summary.qrX, summary.qrY, summary.qrBoxSize)));
  const captionX = summary.qrX + summary.qrBoxSize + 16;
  const captionW = A4_PAGE.contentWidth - summary.qrBoxSize - 16;
  addTextStruct(doc, sect, 'P', () => {
    doc.font(FONT_BOLD).fontSize(10.5).fillColor(INVOICE_PALETTE.ink).text(labels.qrHeading, captionX, summary.qrY + 18, { width: captionW, lineBreak: false });
    doc.font(FONT_REGULAR).fontSize(9.5).fillColor(INVOICE_PALETTE.muted);
    summary.qrCaptionLines.forEach((line, i) => doc.text(line, captionX, summary.qrY + 38 + i * 14, { width: captionW, lineBreak: false }));
  });
  addTextStruct(doc, sect, 'P', () => {
    doc.font(FONT_REGULAR).fontSize(9).fillColor(INVOICE_PALETTE.turf).text(summary.verifyUrlText, summary.qrX, summary.verifyUrlY, { width: A4_PAGE.contentWidth, lineBreak: false, link: verifyUrl, underline: true });
  });
  sect.end();
}

function renderChrome(doc: PDFKit.PDFDocument, plan: InvoiceLayoutPlan, locale: Locale): void {
  const labels = INVOICE_LABELS[locale];
  const sep = locale === 'ja' ? '・' : ' · ';
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i += 1) {
    doc.switchToPage(range.start + i);
    doc.markContent('Artifact');
    if (i > 0) {
      doc.font(FONT_BOLD).fontSize(9).fillColor(INVOICE_PALETTE.muted).text(`Royal Racing${sep}${plan.numberLine}`, A4_PAGE.margin, A4_PAGE.margin, { lineBreak: false });
      doc.font(FONT_REGULAR).text(plan.demoNotice, A4_PAGE.margin + 260, A4_PAGE.margin, { width: A4_PAGE.contentWidth - 260, align: 'right', lineBreak: false });
    }
    const fy = A4_PAGE.height - A4_PAGE.margin - 14;
    doc.strokeColor(INVOICE_PALETTE.rule).lineWidth(0.75).moveTo(A4_PAGE.margin, fy - 7).lineTo(A4_PAGE.margin + A4_PAGE.contentWidth, fy - 7).stroke();
    doc.font(FONT_REGULAR).fontSize(9).fillColor(INVOICE_PALETTE.muted);
    doc.text(plan.footerLeft, A4_PAGE.margin, fy, { width: 410, lineBreak: false });
    doc.text(`${labels.pageLabel} ${i + 1}/${range.count}`, A4_PAGE.margin + 420, fy, { width: A4_PAGE.contentWidth - 420, align: 'right', lineBreak: false });
    doc.endMarkedContent();
  }
}

export async function renderInvoicePdf(
  invoice: Invoice,
  locale: Locale,
  options: RenderInvoicePdfOptions,
): Promise<Uint8Array> {
  const valid = parseInvoice(invoice);
  const runtime = options.runtime ?? loadDefaultPdfKitRuntime();
  const verifyUrl = buildInvoiceVerifyUrl(options.verifyBaseUrl, valid.number, options.verifySecret, locale);
  const labels = INVOICE_LABELS[locale];
  const doc = runtime.createDocument({
    size: 'A4',
    margin: A4_PAGE.margin,
    bufferPages: true,
    tagged: true,
    lang: BCP47_LANG[locale],
    displayTitle: true,
    pdfVersion: '1.7',
    info: {
      Title: formatDocumentTitle(valid.kind, valid.number, locale),
      Author: 'Royal Racing',
      Subject: labels.demoNotice,
      Creator: 'Royal Racing',
      Producer: 'Royal Racing',
      CreationDate: valid.issuedAt,
      ModDate: valid.issuedAt,
    },
  });
  doc.registerFont(FONT_REGULAR, runtime.regularFontPath);
  doc.registerFont(FONT_BOLD, runtime.boldFontPath);
  const measure = (text: string, fontSize: number, bold = false): number => {
    doc.font(bold ? FONT_BOLD : FONT_REGULAR).fontSize(fontSize);
    return doc.widthOfString(text);
  };
  const plan = planInvoiceLayout(valid, locale, verifyUrl, measure, runtime.hasGlyph);
  const root = doc.struct('Document');
  doc.addStructure(root);

  plan.pages.forEach((page, idx) => {
    if (idx > 0) doc.addPage();
    if (page.hasHeader) {
      const headerSect = doc.struct('Sect');
      root.add(headerSect);
      renderHeader(doc, headerSect, plan, locale);
      renderReasonBlock(doc, headerSect, plan);
      renderMetaColumns(doc, headerSect, plan, page);
      headerSect.end();
    }
    if (page.rows.length > 0) renderTable(doc, root, page, plan.columns, locale);
    if (page.summary) renderSummary(doc, root, page.summary, plan.columns, verifyUrl, locale);
  });
  renderChrome(doc, plan, locale);
  root.end();

  return new Promise<Uint8Array>((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(new Uint8Array(Buffer.concat(chunks))));
    doc.end();
  });
}
