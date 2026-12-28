import { parseInvoice, type Invoice, type Locale } from '../snapshot';
import { buildInvoiceVerifyUrl } from '../verify';
import { addTextStruct, drawMonoLogo, drawQrCode, fitLeftText, fitRightText } from './draw-graphics';
import { BCP47_LANG, INVOICE_LABELS, formatDocumentTitle } from './labels';
import {
  A4_PAGE,
  INVOICE_PALETTE,
  TABLE_COLUMNS,
  planInvoiceLayout,
  type InvoiceLayoutPlan,
  type PlannedPage,
  type PlannedSummary,
} from './layout';
import {
  loadDefaultPdfKitRuntime,
  type PdfKitDoc,
  type PdfKitRuntime,
  type PdfKitStruct,
} from './pdfkit-runtime';

const FONT_REGULAR = 'RRRegular';
const FONT_BOLD = 'RRBold';

export interface RenderInvoicePdfOptions {
  verifyBaseUrl: string;
  verifySecret: string;
  runtime?: PdfKitRuntime;
}

function renderHeaderAndMeta(
  doc: PdfKitDoc,
  root: PdfKitStruct,
  plan: InvoiceLayoutPlan,
  page: PlannedPage,
  locale: Locale,
): void {
  const labels = INVOICE_LABELS[locale];
  const top = A4_PAGE.margin;
  const headerSect = doc.struct('Sect');
  root.add(headerSect);
  headerSect.add(doc.struct('Figure', { alt: labels.logoAlt }, () => drawMonoLogo(doc, A4_PAGE.margin, top + 2, 28)));
  addTextStruct(doc, headerSect, 'P', () => {
    doc.font(FONT_BOLD).fontSize(17).fillColor(INVOICE_PALETTE.ink).text('Royal Racing', A4_PAGE.margin + 58, top, { lineBreak: false });
    doc.font(FONT_REGULAR).fontSize(8.5).fillColor(INVOICE_PALETTE.muted).text(labels.tagline, A4_PAGE.margin + 58, top + 21, { lineBreak: false });
  });
  const rightX = A4_PAGE.margin + 280;
  const rightW = A4_PAGE.contentWidth - 280;
  addTextStruct(doc, headerSect, 'H1', () => {
    doc.font(FONT_BOLD).fontSize(19).fillColor(INVOICE_PALETTE.ink).text(plan.headingText, rightX, top - 2, { width: rightW, align: 'right', lineBreak: false });
  });
  addTextStruct(doc, headerSect, 'P', () => {
    doc.font(FONT_REGULAR).fontSize(9).fillColor(INVOICE_PALETTE.muted).text(plan.numberLine, rightX, top + 23, { width: rightW, align: 'right', lineBreak: false });
    doc.text(plan.issuedLine, rightX, top + 36, { width: rightW, align: 'right', lineBreak: false });
    if (plan.originalInvoiceLine) doc.text(plan.originalInvoiceLine, rightX, top + 49, { width: rightW, align: 'right', lineBreak: false });
  });
  const badgeX = A4_PAGE.margin + A4_PAGE.contentWidth - 196;
  doc.markContent('Artifact');
  doc.fillColor(INVOICE_PALETTE.mist).roundedRect(badgeX, plan.demoNoticeY, 196, 20, 4).fill();
  doc.strokeColor(INVOICE_PALETTE.turf).lineWidth(0.75).roundedRect(badgeX, plan.demoNoticeY, 196, 20, 4).stroke();
  doc.endMarkedContent();
  addTextStruct(doc, headerSect, 'P', () => {
    doc.font(FONT_BOLD).fontSize(8.5).fillColor(INVOICE_PALETTE.ink).text(plan.demoNotice, badgeX + 4, plan.demoNoticeY + 5, { width: 188, align: 'center', lineBreak: false });
  });
  doc.markContent('Artifact');
  doc.strokeColor(INVOICE_PALETTE.turf).lineWidth(1.5).moveTo(A4_PAGE.margin, plan.dividerY).lineTo(A4_PAGE.margin + A4_PAGE.contentWidth, plan.dividerY).stroke();
  doc.endMarkedContent();

  let metaY = plan.metaStartY;
  for (const reasonLine of plan.reasonLines) {
    addTextStruct(doc, headerSect, 'P', () => {
      doc.font(FONT_BOLD).fontSize(9).fillColor(INVOICE_PALETTE.ink).text(reasonLine, A4_PAGE.margin, metaY, { lineBreak: false });
    });
    metaY += 12;
  }
  for (const col of page.metaColumns) {
    const colSect = doc.struct('Sect');
    headerSect.add(colSect);
    addTextStruct(doc, colSect, 'H2', () => doc.font(FONT_BOLD).fontSize(8.5).fillColor(INVOICE_PALETTE.turf).text(col.heading, col.x, metaY, { width: col.width, lineBreak: false }));
    addTextStruct(doc, colSect, 'P', () => {
      doc.font(FONT_REGULAR).fontSize(9).fillColor(INVOICE_PALETTE.ink);
      col.lines.forEach((line, idx) => doc.text(line, col.x, metaY + 15 + idx * 12.5, { width: col.width, lineBreak: false }));
    });
    colSect.end();
  }
  headerSect.end();
}

function renderTable(doc: PdfKitDoc, root: PdfKitStruct, page: PlannedPage, locale: Locale): void {
  const labels = INVOICE_LABELS[locale];
  const table = doc.struct('Table');
  root.add(table);
  const thead = doc.struct('THead');
  table.add(thead);
  const y = page.tableHeaderY;
  doc.markContent('Artifact');
  doc.fillColor(INVOICE_PALETTE.mist).rect(A4_PAGE.margin, y, A4_PAGE.contentWidth, 24).fill();
  doc.endMarkedContent();
  doc.font(FONT_BOLD).fontSize(8.5).fillColor(INVOICE_PALETTE.ink);
  const headRow = doc.struct('TR');
  thead.add(headRow);
  addTextStruct(doc, headRow, 'TH', () => doc.text(labels.colDescription, TABLE_COLUMNS.descX + 6, y + 7, { width: TABLE_COLUMNS.descW, lineBreak: false }), { scope: 'col' });
  addTextStruct(doc, headRow, 'TH', () => doc.text(labels.colUnitPrice, TABLE_COLUMNS.unitX, y + 7, { width: TABLE_COLUMNS.unitW, align: 'right', lineBreak: false }), { scope: 'col' });
  addTextStruct(doc, headRow, 'TH', () => doc.text(labels.colQuantity, TABLE_COLUMNS.qtyX, y + 7, { width: TABLE_COLUMNS.qtyW, align: 'right', lineBreak: false }), { scope: 'col' });
  addTextStruct(doc, headRow, 'TH', () => doc.text(labels.colAmount, TABLE_COLUMNS.amountX, y + 7, { width: TABLE_COLUMNS.amountW - 6, align: 'right', lineBreak: false }), { scope: 'col' });
  headRow.end();
  thead.end();

  const tbody = doc.struct('TBody');
  table.add(tbody);
  for (const row of page.rows) {
    const tr = doc.struct('TR');
    tbody.add(tr);
    addTextStruct(doc, tr, 'TD', () => {
      doc.font(FONT_BOLD).fontSize(9.5).fillColor(INVOICE_PALETTE.ink);
      row.titleLines.forEach((line, i) => doc.text(line, TABLE_COLUMNS.descX + 6, row.y + 8 + i * 13, { width: TABLE_COLUMNS.descW, lineBreak: false }));
      doc.font(FONT_REGULAR).fontSize(8.2).fillColor(INVOICE_PALETTE.muted);
      const subStart = row.y + 8 + row.titleLines.length * 13;
      row.subtitleLines.forEach((line, i) => doc.text(line, TABLE_COLUMNS.descX + 6, subStart + i * 11, { width: TABLE_COLUMNS.descW, lineBreak: false }));
    });
    addTextStruct(doc, tr, 'TD', () => fitRightText(doc, row.unitText, FONT_REGULAR, 9.2, TABLE_COLUMNS.unitX, row.y + 8, TABLE_COLUMNS.unitW));
    addTextStruct(doc, tr, 'TD', () => fitRightText(doc, row.qtyText, FONT_REGULAR, 9.2, TABLE_COLUMNS.qtyX, row.y + 8, TABLE_COLUMNS.qtyW));
    addTextStruct(doc, tr, 'TD', () => fitRightText(doc, row.amountText, FONT_REGULAR, 9.2, TABLE_COLUMNS.amountX, row.y + 8, TABLE_COLUMNS.amountW - 6));
    doc.markContent('Artifact');
    doc.strokeColor(INVOICE_PALETTE.rule).lineWidth(0.75).moveTo(A4_PAGE.margin, row.y + row.height).lineTo(A4_PAGE.margin + A4_PAGE.contentWidth, row.y + row.height).stroke();
    doc.endMarkedContent();
    tr.end();
  }
  tbody.end();
  table.end();
}

function renderSummary(doc: PdfKitDoc, root: PdfKitStruct, summary: PlannedSummary, verifyUrl: string, locale: Locale): void {
  const labels = INVOICE_LABELS[locale];
  const sect = doc.struct('Sect');
  root.add(sect);
  addTextStruct(doc, sect, 'H2', () => doc.font(FONT_BOLD).fontSize(8.5).fillColor(INVOICE_PALETTE.turf).text(labels.refundPolicyHeading, A4_PAGE.margin, summary.topY, { lineBreak: false }));
  addTextStruct(doc, sect, 'P', () => {
    doc.font(FONT_REGULAR).fontSize(8.2).fillColor(INVOICE_PALETTE.muted);
    summary.policyLines.forEach((line, i) => doc.text(line, A4_PAGE.margin, summary.topY + 15 + i * 11.5, { width: 224, lineBreak: false }));
  });
  sect.add(doc.struct('Figure', { alt: labels.qrAlt }, () => drawQrCode(doc, verifyUrl, summary.qrX, summary.qrY, summary.qrBoxSize)));
  addTextStruct(doc, sect, 'P', () => {
    doc.font(FONT_BOLD).fontSize(8).fillColor(INVOICE_PALETTE.ink).text(labels.qrHeading, summary.qrX + summary.qrBoxSize + 10, summary.qrY + 32, { width: 120, lineBreak: false });
    doc.font(FONT_REGULAR).fontSize(7.8).fillColor(INVOICE_PALETTE.muted).text(labels.qrCaption, summary.qrX + summary.qrBoxSize + 10, summary.qrY + 45, { width: 120, lineBreak: false });
  });
  const labelX = A4_PAGE.margin + 240;
  const labelW = 142;
  const valX = A4_PAGE.margin + 390;
  const valW = A4_PAGE.contentWidth - 390 - 6;
  addTextStruct(doc, sect, 'P', () => {
    doc.font(FONT_REGULAR).fontSize(9).fillColor(INVOICE_PALETTE.muted).text(summary.subtotalLabel, labelX, summary.topY, { width: labelW, lineBreak: false });
    fitRightText(doc, summary.subtotalValue, FONT_REGULAR, 9, valX, summary.topY, valW);
    doc.font(FONT_REGULAR).fontSize(9).fillColor(INVOICE_PALETTE.muted).text(summary.taxLabel, labelX, summary.topY + 18, { width: labelW, lineBreak: false });
    fitRightText(doc, summary.taxValue, FONT_REGULAR, 9, valX, summary.topY + 18, valW);
  });
  doc.markContent('Artifact');
  doc.strokeColor(INVOICE_PALETTE.ink).lineWidth(1.2).moveTo(labelX, summary.topY + 42).lineTo(A4_PAGE.margin + A4_PAGE.contentWidth, summary.topY + 42).stroke();
  doc.endMarkedContent();
  addTextStruct(doc, sect, 'P', () => {
    fitLeftText(doc, summary.totalLabel, FONT_BOLD, 11.5, labelX, summary.topY + 52, labelW);
    fitRightText(doc, summary.totalValue, FONT_BOLD, 11.5, valX, summary.topY + 52, valW);
    doc.font(FONT_REGULAR).fontSize(9).fillColor(INVOICE_PALETTE.muted).text(summary.paidLabel, labelX, summary.topY + 76, { width: labelW, lineBreak: false });
    fitRightText(doc, summary.paidValue, FONT_REGULAR, 9, valX, summary.topY + 76, valW);
  });
  sect.end();
}

function renderChrome(doc: PdfKitDoc, plan: InvoiceLayoutPlan, locale: Locale): void {
  const labels = INVOICE_LABELS[locale];
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i += 1) {
    doc.switchToPage(range.start + i);
    doc.markContent('Artifact');
    if (i > 0) {
      doc.font(FONT_BOLD).fontSize(8.2).fillColor(INVOICE_PALETTE.muted).text(`Royal Racing — ${plan.numberLine}`, A4_PAGE.margin, A4_PAGE.margin - 4, { lineBreak: false });
      doc.font(FONT_REGULAR).text(plan.demoNotice, A4_PAGE.margin + 300, A4_PAGE.margin - 4, { width: A4_PAGE.contentWidth - 300, align: 'right', lineBreak: false });
    }
    const fy = A4_PAGE.height - A4_PAGE.margin - 12;
    doc.strokeColor(INVOICE_PALETTE.rule).lineWidth(0.75).moveTo(A4_PAGE.margin, fy - 8).lineTo(A4_PAGE.margin + A4_PAGE.contentWidth, fy - 8).stroke();
    doc.font(FONT_REGULAR).fontSize(7.6).fillColor(INVOICE_PALETTE.muted);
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
    if (page.hasHeader) renderHeaderAndMeta(doc, root, plan, page, locale);
    if (page.rows.length > 0) renderTable(doc, root, page, locale);
    if (page.summary) renderSummary(doc, root, page.summary, verifyUrl, locale);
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
