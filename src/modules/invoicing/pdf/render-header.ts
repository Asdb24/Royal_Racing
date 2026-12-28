import type { Locale } from '../snapshot';
import { addTextStruct, drawMonoLogo } from './draw-graphics';
import { INVOICE_LABELS } from './labels';
import { A4_PAGE, INVOICE_PALETTE, type InvoiceLayoutPlan, type PlannedPage } from './layout';

export const FONT_REGULAR = 'RRRegular';
export const FONT_BOLD = 'RRBold';

export function renderHeader(
  doc: PDFKit.PDFDocument,
  headerSect: PDFKit.PDFStructureElement,
  plan: InvoiceLayoutPlan,
  locale: Locale,
): void {
  const labels = INVOICE_LABELS[locale];
  const top = A4_PAGE.margin;
  headerSect.add(doc.struct('Figure', { alt: labels.logoAlt }, () => drawMonoLogo(doc, A4_PAGE.margin, top + 4, 30)));
  addTextStruct(doc, headerSect, 'P', () => {
    doc.font(FONT_BOLD).fontSize(18).fillColor(INVOICE_PALETTE.ink).text('Royal Racing', A4_PAGE.margin + 60, top, { lineBreak: false });
    doc.font(FONT_REGULAR).fontSize(9.5).fillColor(INVOICE_PALETTE.muted).text(labels.tagline, A4_PAGE.margin + 60, top + 29, { lineBreak: false });
  });
  const rightX = A4_PAGE.margin + 280;
  const rightW = A4_PAGE.contentWidth - 280;
  addTextStruct(doc, headerSect, 'H1', () => {
    doc.font(FONT_BOLD).fontSize(20).fillColor(INVOICE_PALETTE.ink).text(plan.headingText, rightX, top - 2, { width: rightW, align: 'right', lineBreak: false });
  });
  addTextStruct(doc, headerSect, 'P', () => {
    doc.font(FONT_REGULAR).fontSize(10).fillColor(INVOICE_PALETTE.muted);
    doc.text(plan.numberLine, rightX, top + 31, { width: rightW, align: 'right', lineBreak: false });
    doc.text(plan.issuedLine, rightX, top + 46, { width: rightW, align: 'right', lineBreak: false });
    if (plan.originalInvoiceLine) {
      doc.text(plan.originalInvoiceLine, rightX, top + 61, { width: rightW, align: 'right', lineBreak: false });
    }
  });
  const badgeX = A4_PAGE.margin + A4_PAGE.contentWidth - plan.demoBadgeWidth;
  doc.markContent('Artifact');
  doc.fillColor(INVOICE_PALETTE.mist).roundedRect(badgeX, plan.demoNoticeY, plan.demoBadgeWidth, 24, 4).fill();
  doc.strokeColor(INVOICE_PALETTE.turf).lineWidth(0.75).roundedRect(badgeX, plan.demoNoticeY, plan.demoBadgeWidth, 24, 4).stroke();
  doc.endMarkedContent();
  addTextStruct(doc, headerSect, 'P', () => {
    doc.font(FONT_BOLD).fontSize(9.5).fillColor(INVOICE_PALETTE.ink).text(plan.demoNotice, badgeX + 6, plan.demoNoticeY + 5, { width: plan.demoBadgeWidth - 12, align: 'center', lineBreak: false });
  });
  doc.markContent('Artifact');
  doc.strokeColor(INVOICE_PALETTE.turf).lineWidth(1.5).moveTo(A4_PAGE.margin, plan.dividerY).lineTo(A4_PAGE.margin + A4_PAGE.contentWidth, plan.dividerY).stroke();
  doc.endMarkedContent();
}

export function renderReasonBlock(
  doc: PDFKit.PDFDocument,
  headerSect: PDFKit.PDFStructureElement,
  plan: InvoiceLayoutPlan,
): void {
  const block = plan.reasonBlock;
  if (!block) return;
  doc.markContent('Artifact');
  doc.fillColor(INVOICE_PALETTE.mist).rect(A4_PAGE.margin, block.y, A4_PAGE.contentWidth, block.height).fill();
  doc.fillColor(INVOICE_PALETTE.turf).rect(A4_PAGE.margin, block.y, 3, block.height).fill();
  doc.endMarkedContent();
  addTextStruct(doc, headerSect, 'P', () => {
    doc.font(FONT_BOLD).fontSize(10.5).fillColor(INVOICE_PALETTE.ink);
    block.lines.forEach((line, idx) => {
      doc.text(line, A4_PAGE.margin + 14, block.y + 10 + idx * 15.5, { width: A4_PAGE.contentWidth - 28, lineBreak: false });
    });
  });
}

export function renderMetaColumns(
  doc: PDFKit.PDFDocument,
  headerSect: PDFKit.PDFStructureElement,
  plan: InvoiceLayoutPlan,
  page: PlannedPage,
): void {
  for (const col of page.metaColumns) {
    const colSect = doc.struct('Sect');
    headerSect.add(colSect);
    addTextStruct(doc, colSect, 'H2', () => {
      doc.font(FONT_BOLD).fontSize(9.5).fillColor(INVOICE_PALETTE.turf).text(col.heading, col.x, plan.metaStartY, { width: col.width, lineBreak: false });
    });
    addTextStruct(doc, colSect, 'P', () => {
      col.lines.forEach((line, idx) => {
        const ly = plan.metaStartY + 18 + idx * 15.5;
        doc.font(FONT_REGULAR).fontSize(10.5);
        if (line.link) {
          doc.fillColor(INVOICE_PALETTE.turf).text(line.text, col.x, ly, {
            width: col.width,
            lineBreak: false,
            link: line.link,
            underline: true,
          });
        } else {
          doc.fillColor(INVOICE_PALETTE.ink).text(line.text, col.x, ly, {
            width: col.width,
            lineBreak: false,
          });
        }
      });
    });
    colSect.end();
  }
}
