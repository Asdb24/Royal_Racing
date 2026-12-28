import type { Invoice, InvoiceLine, Locale } from '../snapshot';
import { formatInvoiceDate, formatInvoiceMoney, formatPaymentTimestamp } from './format';
import {
  INVOICE_LABELS,
  formatDocumentTitle,
  formatLineSubtitle,
  formatLineTitle,
  formatPaymentStatus,
  formatRefundPolicySummary,
  formatTaxLabel,
} from './labels';
import {
  TABLE_COLUMNS,
  type InvoiceLayoutPlan,
  type MetaColumn,
  type PlannedPage,
  type PlannedRow,
  type PlannedSummary,
  type TableColumns,
} from './layout-types';
import {
  A4_PAGE,
  INVOICE_PALETTE,
  sanitizePdfText,
  wrapLines,
  type GlyphChecker,
  type TextMeasurer,
} from './text-wrap';

export {
  A4_PAGE,
  INVOICE_PALETTE,
  TABLE_COLUMNS,
  sanitizePdfText,
  wrapLines,
  type GlyphChecker,
  type InvoiceLayoutPlan,
  type MetaColumn,
  type PlannedPage,
  type PlannedRow,
  type PlannedSummary,
  type TableColumns,
  type TextMeasurer,
};

const FOOTER_RESERVE = 26;
const CONTENT_BOTTOM_Y = A4_PAGE.height - A4_PAGE.margin - FOOTER_RESERVE;
const CONTINUATION_TOP_Y = A4_PAGE.margin + 28;
const TABLE_HEADER_H = 24;
const ROW_PAD_Y = 8;
const SUMMARY_HEIGHT = 176;
const QR_BOX_SIZE = 96;

function buildMetaColumns(
  invoice: Invoice,
  locale: Locale,
  measure: TextMeasurer,
  clean: (s: string) => string,
): MetaColumn[] {
  const labels = INVOICE_LABELS[locale];
  const snap = invoice.snapshot;
  const colW = (A4_PAGE.contentWidth - 32) / 3;
  const wrapMeta = (s: string) => wrapLines(clean(s), colW, (t) => measure(t, 9));

  const sellerLines = [
    ...wrapMeta(snap.seller.name[locale]),
    ...wrapMeta(snap.seller.address[locale]),
    ...wrapMeta(snap.seller.supportEmail),
  ];
  const buyerLines = [...wrapMeta(snap.buyer.name), ...wrapMeta(snap.buyer.email)];
  if (snap.buyer.billing?.companyName) buyerLines.push(...wrapMeta(snap.buyer.billing.companyName));
  if (snap.buyer.billing?.address) buyerLines.push(...wrapMeta(snap.buyer.billing.address));
  if (snap.buyer.billing?.taxId) {
    buyerLines.push(...wrapMeta(`${labels.taxIdLabel}: ${snap.buyer.billing.taxId}`));
  }
  const paymentLines = [
    ...wrapMeta(`${labels.paidAtLabel}: ${formatPaymentTimestamp(snap.payment.paidAt, locale)}`),
    ...wrapMeta(
      snap.payment.cardLast4
        ? `${snap.payment.methodLabel[locale]}, ${labels.cardLast4Prefix} ${snap.payment.cardLast4}`
        : snap.payment.methodLabel[locale],
    ),
    ...wrapMeta(`${labels.orderLabel}: ${snap.orderCode}`),
    ...wrapMeta(`${labels.transactionLabel}: ${snap.payment.transactionRef}`),
    ...wrapMeta(formatPaymentStatus(snap.payment.status, locale)),
  ];
  return [
    { heading: labels.sellerHeading, lines: sellerLines, x: A4_PAGE.margin, width: colW },
    { heading: labels.buyerHeading, lines: buyerLines, x: A4_PAGE.margin + colW + 16, width: colW },
    { heading: labels.paymentHeading, lines: paymentLines, x: A4_PAGE.margin + (colW + 16) * 2, width: colW },
  ];
}

function measureRow(
  line: InvoiceLine,
  locale: Locale,
  currency: Invoice['snapshot']['totals']['currency'],
  measure: TextMeasurer,
  clean: (s: string) => string,
): Omit<PlannedRow, 'y'> {
  const titleLines = wrapLines(clean(formatLineTitle(line, locale)), TABLE_COLUMNS.descW, (t) => measure(t, 9.5, true));
  const subtitleLines = wrapLines(clean(formatLineSubtitle(line, locale)), TABLE_COLUMNS.descW, (t) => measure(t, 8.2));
  const height = Math.max(30, titleLines.length * 13 + subtitleLines.length * 11 + ROW_PAD_Y * 2);
  return {
    height,
    titleLines,
    subtitleLines,
    unitText: formatInvoiceMoney(line.unitMinor, currency),
    qtyText: String(line.quantity),
    amountText: formatInvoiceMoney(line.totalMinor, currency),
  };
}

function measureSummary(
  invoice: Invoice,
  locale: Locale,
  measure: TextMeasurer,
  clean: (s: string) => string,
): { policyLines: string[]; qrOffsetY: number; height: number } {
  const policyLines = formatRefundPolicySummary(invoice.snapshot.refundPolicy, locale).flatMap((l) =>
    wrapLines(clean(l), 224, (t) => measure(t, 8.2)),
  );
  const policyBottomRel = 15 + policyLines.length * 11.5;
  const qrOffsetY = Math.max(60, policyBottomRel + 8);
  const height = Math.max(SUMMARY_HEIGHT, qrOffsetY + QR_BOX_SIZE + 20);
  return { policyLines, qrOffsetY, height };
}

function buildSummary(
  invoice: Invoice,
  locale: Locale,
  topY: number,
  measured: { policyLines: string[]; qrOffsetY: number; height: number },
): PlannedSummary {
  const labels = INVOICE_LABELS[locale];
  const totals = invoice.snapshot.totals;
  const isAdj = invoice.kind === 'adjustment';
  return {
    topY,
    bottomY: topY + measured.height,
    policyLines: measured.policyLines,
    subtotalLabel: labels.subtotalLabel,
    subtotalValue: formatInvoiceMoney(totals.netMinor, totals.currency),
    taxLabel: formatTaxLabel(totals.taxRateBps, locale),
    taxValue: formatInvoiceMoney(totals.taxMinor, totals.currency),
    totalLabel: `${isAdj ? labels.adjustmentTotalLabel : labels.totalLabel} (${totals.currency})`,
    totalValue: formatInvoiceMoney(totals.totalMinor, totals.currency),
    paidLabel: isAdj ? labels.refundedTotalLabel : labels.paidTotalLabel,
    paidValue: formatInvoiceMoney(totals.totalMinor, totals.currency),
    qrBoxSize: QR_BOX_SIZE,
    qrX: A4_PAGE.margin,
    qrY: topY + measured.qrOffsetY,
  };
}

function newContinuationPage(pageIndex: number): PlannedPage {
  return {
    pageIndex,
    hasHeader: false,
    metaColumns: [],
    tableHeaderY: CONTINUATION_TOP_Y,
    rows: [],
    summary: null,
  };
}

function paginateRows(
  metaColumns: MetaColumn[],
  firstTableY: number,
  measuredRows: Array<Omit<PlannedRow, 'y'>>,
  summaryHeight: number,
  makeSummary: (topY: number) => PlannedSummary,
): PlannedPage[] {
  const pages: PlannedPage[] = [];
  let page: PlannedPage = { pageIndex: 0, hasHeader: true, metaColumns, tableHeaderY: firstTableY, rows: [], summary: null };
  let cursorY = firstTableY + TABLE_HEADER_H;
  const firstRow = measuredRows[0];
  if (firstRow && cursorY + firstRow.height > CONTENT_BOTTOM_Y) {
    pages.push(page);
    page = newContinuationPage(pages.length);
    cursorY = page.tableHeaderY + TABLE_HEADER_H;
  }
  for (const row of measuredRows) {
    if (cursorY + row.height > CONTENT_BOTTOM_Y && page.rows.length > 0) {
      pages.push(page);
      page = newContinuationPage(pages.length);
      cursorY = page.tableHeaderY + TABLE_HEADER_H;
    }
    page.rows.push({ ...row, y: cursorY });
    cursorY += row.height;
  }
  const summaryTop = cursorY + 18;
  if (summaryTop + summaryHeight > CONTENT_BOTTOM_Y) {
    pages.push(page);
    page = newContinuationPage(pages.length);
    page.summary = makeSummary(CONTINUATION_TOP_Y + 6);
  } else {
    page.summary = makeSummary(summaryTop);
  }
  pages.push(page);
  return pages;
}

export function planInvoiceLayout(
  invoice: Invoice,
  locale: Locale,
  verifyUrl: string,
  measure: TextMeasurer,
  hasGlyph?: GlyphChecker,
): InvoiceLayoutPlan {
  const labels = INVOICE_LABELS[locale];
  const clean = (s: string) => sanitizePdfText(s, hasGlyph);
  const metaColumns = buildMetaColumns(invoice, locale, measure, clean);
  const maxMetaLines = Math.max(...metaColumns.map((col) => col.lines.length));
  const origNum = invoice.originalNumber ?? invoice.snapshot.originalInvoiceNumber ?? null;
  const demoNoticeY = A4_PAGE.margin + 54 + (origNum ? 16 : 0);
  const dividerY = demoNoticeY + 28;
  const metaStartY = dividerY + 14;
  const reasonLines =
    invoice.kind === 'adjustment' && invoice.snapshot.adjustmentReason
      ? wrapLines(clean(`${labels.reasonLabel}: ${invoice.snapshot.adjustmentReason[locale]}`), A4_PAGE.contentWidth, (t) => measure(t, 9, true))
      : [];
  const firstTableY = metaStartY + reasonLines.length * 12 + 18 + maxMetaLines * 12.5 + 18;
  const measuredRows = invoice.snapshot.lines.map((line) =>
    measureRow(line, locale, invoice.snapshot.totals.currency, measure, clean),
  );
  const summaryMetrics = measureSummary(invoice, locale, measure, clean);
  const pages = paginateRows(metaColumns, firstTableY, measuredRows, summaryMetrics.height, (topY) =>
    buildSummary(invoice, locale, topY, summaryMetrics),
  );
  return {
    title: formatDocumentTitle(invoice.kind, invoice.number, locale),
    headingText: invoice.kind === 'adjustment' ? labels.adjustmentTitle : labels.invoiceTitle,
    numberLine: `${labels.invoiceNumberPrefix} ${invoice.number}`,
    issuedLine: `${labels.issuedLabel} ${formatInvoiceDate(invoice.issuedAt, locale)}`,
    originalInvoiceLine: origNum ? `${labels.originalInvoiceLabel}: ${origNum}` : null,
    demoNoticeY,
    dividerY,
    metaStartY,
    reasonLines,
    demoNotice: labels.demoNotice,
    verifyUrl,
    footerLeft: labels.footerDisclaimer,
    pages,
    pageCount: pages.length,
  };
}
