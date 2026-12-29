import type { Invoice, InvoiceLine, Locale } from '../snapshot';
import { formatInvoiceDate, formatInvoiceMoney, formatPaymentTimestamp } from './format';
import {
  INVOICE_LABELS,
  formatDocumentTitle,
  formatLineSubtitle,
  formatLineTitle,
  formatPaymentMethod,
  formatPaymentStatus,
} from './labels';
import { LAYOUT_METRICS, buildSummary, measureSummary, paginateRows, resolveTableColumns } from './layout-paginate';
import {
  TABLE_COLUMNS,
  type InvoiceLayoutPlan,
  type MetaColumn,
  type MetaLine,
  type PlannedPage,
  type PlannedRow,
  type PlannedSummary,
  type ReasonBlock,
  type TableColumns,
} from './layout-types';
import {
  A4_PAGE,
  INVOICE_PALETTE,
  formatShortVerifyUrl,
  sanitizePdfText,
  wrapLines,
  type GlyphChecker,
  type TextMeasurer,
} from './text-wrap';

export {
  A4_PAGE,
  INVOICE_PALETTE,
  TABLE_COLUMNS,
  formatShortVerifyUrl,
  sanitizePdfText,
  wrapLines,
  type GlyphChecker,
  type InvoiceLayoutPlan,
  type MetaColumn,
  type MetaLine,
  type PlannedPage,
  type PlannedRow,
  type PlannedSummary,
  type ReasonBlock,
  type TableColumns,
  type TextMeasurer,
};

function buildMetaColumns(
  invoice: Invoice,
  locale: Locale,
  measure: TextMeasurer,
  clean: (s: string) => string,
): MetaColumn[] {
  const labels = INVOICE_LABELS[locale];
  const snap = invoice.snapshot;
  const colWidths = [148, 148, 183.28] as const;
  const gutter = 14;
  const wrapAt = (s: string, width: number, link?: string): MetaLine[] =>
    wrapLines(clean(s), width, (t) => measure(t, LAYOUT_METRICS.bodyFontSize)).map((text) =>
      link ? { text, link } : { text },
    );

  const sellerLines = [
    ...wrapAt(snap.seller.name[locale], colWidths[0]),
    ...wrapAt(snap.seller.address[locale], colWidths[0]),
    ...wrapAt(snap.seller.supportEmail, colWidths[0], `mailto:${snap.seller.supportEmail}`),
  ];
  const buyerLines = [
    ...wrapAt(snap.buyer.name, colWidths[1]),
    ...wrapAt(snap.buyer.email, colWidths[1]),
  ];
  if (snap.buyer.billing?.companyName) {
    buyerLines.push(...wrapAt(snap.buyer.billing.companyName, colWidths[1]));
  }
  if (snap.buyer.billing?.address) {
    buyerLines.push(...wrapAt(snap.buyer.billing.address, colWidths[1]));
  }
  if (snap.buyer.billing?.taxId) {
    buyerLines.push(...wrapAt(`${labels.taxIdLabel}: ${snap.buyer.billing.taxId}`, colWidths[1]));
  }
  const paymentLines = [
    ...wrapAt(`${labels.paidAtLabel}: ${formatPaymentTimestamp(snap.payment.paidAt, locale)}`, colWidths[2]),
    ...wrapAt(formatPaymentMethod(snap.payment, locale), colWidths[2]),
    ...wrapAt(`${labels.orderLabel}: ${snap.orderCode}`, colWidths[2]),
    ...wrapAt(`${labels.transactionLabel}: ${snap.payment.transactionRef}`, colWidths[2]),
    ...wrapAt(`${labels.statusLabel}: ${formatPaymentStatus(snap.payment.status, locale)}`, colWidths[2]),
  ];
  return [
    { heading: labels.sellerHeading, lines: sellerLines, x: A4_PAGE.margin, width: colWidths[0] },
    { heading: labels.buyerHeading, lines: buyerLines, x: A4_PAGE.margin + colWidths[0] + gutter, width: colWidths[1] },
    {
      heading: labels.paymentHeading,
      lines: paymentLines,
      x: A4_PAGE.margin + colWidths[0] + colWidths[1] + gutter * 2,
      width: colWidths[2],
    },
  ];
}

function measureRow(
  line: InvoiceLine,
  locale: Locale,
  currency: Invoice['snapshot']['totals']['currency'],
  measure: TextMeasurer,
  clean: (s: string) => string,
  descW: number,
): Omit<PlannedRow, 'y'> {
  const titleLines = wrapLines(
    clean(formatLineTitle(line, locale)),
    descW,
    (t) => measure(t, LAYOUT_METRICS.bodyFontSize, true),
  );
  const subtitleLines = wrapLines(
    clean(formatLineSubtitle(line, locale)),
    descW,
    (t) => measure(t, LAYOUT_METRICS.secondaryFontSize),
  );
  const height = Math.max(
    38,
    LAYOUT_METRICS.rowPadY * 2 +
      titleLines.length * LAYOUT_METRICS.bodyLineStep +
      2 +
      subtitleLines.length * LAYOUT_METRICS.secondaryLineStep,
  );
  return {
    height,
    titleLines,
    subtitleLines,
    unitText: formatInvoiceMoney(line.unitMinor, currency, locale),
    qtyText: String(line.quantity),
    amountText: formatInvoiceMoney(line.totalMinor, currency, locale),
  };
}

function buildReasonBlock(
  invoice: Invoice,
  locale: Locale,
  dividerY: number,
  measure: TextMeasurer,
  clean: (s: string) => string,
): ReasonBlock | null {
  if (invoice.kind !== 'adjustment' || !invoice.snapshot.adjustmentReason) {
    return null;
  }
  const labels = INVOICE_LABELS[locale];
  const lines = wrapLines(
    clean(`${labels.reasonLabel}: ${invoice.snapshot.adjustmentReason[locale]}`),
    A4_PAGE.contentWidth - 28,
    (t) => measure(t, LAYOUT_METRICS.bodyFontSize, true),
  );
  return {
    y: dividerY + 14,
    height: 10 + lines.length * LAYOUT_METRICS.bodyLineStep + 10,
    lines,
  };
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
  const demoNoticeY = A4_PAGE.margin + (origNum ? 83 : 68);
  const demoBadgeWidth = Math.min(
    232,
    Math.max(126, Math.ceil(measure(labels.demoNotice, LAYOUT_METRICS.secondaryFontSize, true) + 28)),
  );
  const dividerY = demoNoticeY + 24 + 14;
  const reasonBlock = buildReasonBlock(invoice, locale, dividerY, measure, clean);
  const metaStartY = reasonBlock ? reasonBlock.y + reasonBlock.height + 16 : dividerY + 16;
  const firstTableY = metaStartY + 18 + maxMetaLines * LAYOUT_METRICS.bodyLineStep + 20;
  const columns = resolveTableColumns(invoice, locale, measure);
  const measuredRows = invoice.snapshot.lines.map((line) =>
    measureRow(line, locale, invoice.snapshot.totals.currency, measure, clean, columns.descW),
  );
  const summaryMetrics = measureSummary(invoice, locale, verifyUrl, measure, clean);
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
    demoBadgeWidth,
    dividerY,
    reasonBlock,
    metaStartY,
    columns,
    demoNotice: labels.demoNotice,
    verifyUrl,
    footerLeft: labels.footerDisclaimer,
    pages,
    pageCount: pages.length,
  };
}
