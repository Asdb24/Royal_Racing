import type { Invoice, Locale } from '../snapshot';
import { formatInvoiceMoney } from './format';
import { INVOICE_LABELS, formatRefundPolicySummary, formatTaxLabel } from './labels';
import {
  TABLE_COLUMNS,
  type MetaColumn,
  type PlannedPage,
  type PlannedRow,
  type PlannedSummary,
  type TableColumns,
} from './layout-types';
import { A4_PAGE, formatShortVerifyUrl, wrapLines, type TextMeasurer } from './text-wrap';

export const LAYOUT_METRICS = {
  footerReserve: 28,
  contentBottomY: A4_PAGE.height - A4_PAGE.margin - 28,
  continuationTopY: A4_PAGE.margin + 24,
  tableHeaderH: 28,
  rowPadY: 9,
  summaryGap: 18,
  qrBoxSize: 84,
  bodyFontSize: 10.5,
  bodyLineStep: 15.5,
  secondaryFontSize: 9.5,
  secondaryLineStep: 14,
  policyLineStep: 14.5,
  utilityFontSize: 9,
} as const;

export interface SummaryMetrics {
  policyLines: string[];
  verifyDividerOffsetY: number;
  qrOffsetY: number;
  qrCaptionLines: string[];
  verifyUrlText: string;
  verifyUrlOffsetY: number;
  height: number;
}

export function resolveTableColumns(
  invoice: Invoice,
  locale: Locale,
  measure: TextMeasurer,
): TableColumns {
  const currency = invoice.snapshot.totals.currency;
  const totals = invoice.snapshot.totals;
  const minUnitW = invoice.snapshot.lines.reduce(
    (max, line) => Math.max(max, Math.ceil(measure(formatInvoiceMoney(line.unitMinor, currency, locale), LAYOUT_METRICS.utilityFontSize) + 2)),
    TABLE_COLUMNS.unitW,
  );
  const minQtyW = invoice.snapshot.lines.reduce(
    (max, line) => Math.max(max, Math.ceil(measure(String(line.quantity), LAYOUT_METRICS.utilityFontSize) + 2)),
    TABLE_COLUMNS.qtyW,
  );
  const amountTexts = [
    ...invoice.snapshot.lines.map((line) => formatInvoiceMoney(line.totalMinor, currency, locale)),
    formatInvoiceMoney(totals.netMinor, currency, locale),
    formatInvoiceMoney(totals.taxMinor, currency, locale),
    formatInvoiceMoney(totals.totalMinor, currency, locale),
  ];
  const minAmountW = amountTexts.reduce(
    (max, text) => Math.max(max, Math.ceil(measure(text, LAYOUT_METRICS.utilityFontSize, true) + 2)),
    TABLE_COLUMNS.amountW,
  );
  if (
    minUnitW <= TABLE_COLUMNS.unitW &&
    minQtyW <= TABLE_COLUMNS.qtyW &&
    minAmountW <= TABLE_COLUMNS.amountW
  ) {
    return TABLE_COLUMNS;
  }
  const rightEdge = A4_PAGE.margin + A4_PAGE.contentWidth - 6;
  const gap = 8;
  const amountX = rightEdge - minAmountW;
  const qtyX = amountX - gap - minQtyW;
  const unitX = qtyX - gap - minUnitW;
  const descX = TABLE_COLUMNS.descX;
  return {
    descX,
    descW: Math.max(120, unitX - 12 - descX),
    unitX,
    unitW: minUnitW,
    qtyX,
    qtyW: minQtyW,
    amountX,
    amountW: minAmountW,
  };
}

export function measureSummary(
  invoice: Invoice,
  locale: Locale,
  verifyUrl: string,
  measure: TextMeasurer,
  clean: (s: string) => string,
  policyW: number = TABLE_COLUMNS.descW,
): SummaryMetrics {
  const labels = INVOICE_LABELS[locale];
  const policyLines = formatRefundPolicySummary(invoice.snapshot.refundPolicy, locale).flatMap((l) =>
    wrapLines(clean(l), policyW, (t) => measure(t, LAYOUT_METRICS.secondaryFontSize)),
  );
  const verifyDividerOffsetY = Math.max(104, 18 + policyLines.length * LAYOUT_METRICS.policyLineStep) + 18;
  const qrOffsetY = verifyDividerOffsetY + 16;
  const captionW = A4_PAGE.contentWidth - LAYOUT_METRICS.qrBoxSize - 16;
  const qrCaptionLines = wrapLines(
    clean(labels.qrCaption),
    captionW,
    (t) => measure(t, LAYOUT_METRICS.secondaryFontSize),
  );
  const verifyUrlText = formatShortVerifyUrl(
    verifyUrl,
    A4_PAGE.contentWidth,
    (t) => measure(t, LAYOUT_METRICS.utilityFontSize),
  );
  const captionBottomOffset = qrOffsetY + 38 + qrCaptionLines.length * LAYOUT_METRICS.secondaryLineStep;
  const verifyUrlOffsetY = Math.max(qrOffsetY + LAYOUT_METRICS.qrBoxSize, captionBottomOffset) + 8;
  return {
    policyLines,
    verifyDividerOffsetY,
    qrOffsetY,
    qrCaptionLines,
    verifyUrlText,
    verifyUrlOffsetY,
    height: verifyUrlOffsetY + 15,
  };
}

export function buildSummary(
  invoice: Invoice,
  locale: Locale,
  topY: number,
  m: SummaryMetrics,
): PlannedSummary {
  const labels = INVOICE_LABELS[locale];
  const totals = invoice.snapshot.totals;
  const isAdj = invoice.kind === 'adjustment';
  return {
    topY,
    bottomY: topY + m.height,
    policyLines: m.policyLines,
    subtotalLabel: labels.subtotalLabel,
    subtotalValue: formatInvoiceMoney(totals.netMinor, totals.currency, locale),
    taxLabel: formatTaxLabel(totals.taxRateBps, locale),
    taxValue: formatInvoiceMoney(totals.taxMinor, totals.currency, locale),
    totalLabel: `${isAdj ? labels.adjustmentTotalLabel : labels.totalLabel} (${totals.currency})`,
    totalValue: formatInvoiceMoney(totals.totalMinor, totals.currency, locale),
    paidLabel: isAdj ? labels.refundedTotalLabel : labels.paidTotalLabel,
    paidValue: formatInvoiceMoney(totals.totalMinor, totals.currency, locale),
    verifyDividerY: topY + m.verifyDividerOffsetY,
    qrBoxSize: LAYOUT_METRICS.qrBoxSize,
    qrX: A4_PAGE.margin,
    qrY: topY + m.qrOffsetY,
    qrCaptionLines: m.qrCaptionLines,
    verifyUrlText: m.verifyUrlText,
    verifyUrlY: topY + m.verifyUrlOffsetY,
  };
}

function newContinuationPage(pageIndex: number): PlannedPage {
  return {
    pageIndex,
    hasHeader: false,
    metaColumns: [],
    tableHeaderY: LAYOUT_METRICS.continuationTopY,
    rows: [],
    summary: null,
  };
}

function appendSummaryPage(
  pages: PlannedPage[],
  lastPage: PlannedPage,
  cursorY: number,
  totalRows: number,
  summaryHeight: number,
  makeSummary: (topY: number) => PlannedSummary,
): void {
  const summaryTop = cursorY + LAYOUT_METRICS.summaryGap;
  if (summaryTop + summaryHeight <= LAYOUT_METRICS.contentBottomY) {
    lastPage.summary = makeSummary(summaryTop);
    pages.push(lastPage);
    return;
  }
  if (totalRows >= 2 && lastPage.rows.length >= 2) {
    const pulled = lastPage.rows.pop()!;
    pages.push(lastPage);
    const nextPage = newContinuationPage(pages.length);
    const pulledY = nextPage.tableHeaderY + LAYOUT_METRICS.tableHeaderH;
    nextPage.rows.push({ ...pulled, y: pulledY });
    const nextSummaryTop = pulledY + pulled.height + LAYOUT_METRICS.summaryGap;
    if (nextSummaryTop + summaryHeight <= LAYOUT_METRICS.contentBottomY) {
      nextPage.summary = makeSummary(nextSummaryTop);
      pages.push(nextPage);
      return;
    }
    pages.push(nextPage);
    const tailPage = newContinuationPage(pages.length);
    tailPage.summary = makeSummary(LAYOUT_METRICS.continuationTopY + 4);
    pages.push(tailPage);
    return;
  }
  pages.push(lastPage);
  const summaryPage = newContinuationPage(pages.length);
  summaryPage.summary = makeSummary(LAYOUT_METRICS.continuationTopY + 4);
  pages.push(summaryPage);
}

export function paginateRows(
  metaColumns: MetaColumn[],
  firstTableY: number,
  measuredRows: Array<Omit<PlannedRow, 'y'>>,
  summaryHeight: number,
  makeSummary: (topY: number) => PlannedSummary,
): PlannedPage[] {
  const pages: PlannedPage[] = [];
  let page: PlannedPage = {
    pageIndex: 0,
    hasHeader: true,
    metaColumns,
    tableHeaderY: firstTableY,
    rows: [],
    summary: null,
  };
  let cursorY = firstTableY + LAYOUT_METRICS.tableHeaderH;
  const firstRow = measuredRows[0];
  if (firstRow && cursorY + firstRow.height > LAYOUT_METRICS.contentBottomY) {
    pages.push(page);
    page = newContinuationPage(pages.length);
    cursorY = page.tableHeaderY + LAYOUT_METRICS.tableHeaderH;
  }
  for (const row of measuredRows) {
    if (cursorY + row.height > LAYOUT_METRICS.contentBottomY && page.rows.length > 0) {
      pages.push(page);
      page = newContinuationPage(pages.length);
      cursorY = page.tableHeaderY + LAYOUT_METRICS.tableHeaderH;
    }
    page.rows.push({ ...row, y: cursorY });
    cursorY += row.height;
  }
  appendSummaryPage(pages, page, cursorY, measuredRows.length, summaryHeight, makeSummary);
  return pages;
}
