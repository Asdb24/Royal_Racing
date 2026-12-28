import { A4_PAGE } from './text-wrap';

export interface TableColumns {
  descX: number;
  descW: number;
  unitX: number;
  unitW: number;
  qtyX: number;
  qtyW: number;
  amountX: number;
  amountW: number;
}

export const TABLE_COLUMNS: TableColumns = {
  descX: A4_PAGE.margin,
  descW: 228,
  unitX: A4_PAGE.margin + 244,
  unitW: 96,
  qtyX: A4_PAGE.margin + 348,
  qtyW: 34,
  amountX: A4_PAGE.margin + 390,
  amountW: A4_PAGE.contentWidth - 390,
};

export interface MetaColumn {
  heading: string;
  lines: string[];
  x: number;
  width: number;
}

export interface PlannedRow {
  y: number;
  height: number;
  titleLines: string[];
  subtitleLines: string[];
  unitText: string;
  qtyText: string;
  amountText: string;
}

export interface PlannedSummary {
  topY: number;
  bottomY: number;
  policyLines: string[];
  subtotalLabel: string;
  subtotalValue: string;
  taxLabel: string;
  taxValue: string;
  totalLabel: string;
  totalValue: string;
  paidLabel: string;
  paidValue: string;
  qrBoxSize: number;
  qrX: number;
  qrY: number;
}

export interface PlannedPage {
  pageIndex: number;
  hasHeader: boolean;
  metaColumns: MetaColumn[];
  tableHeaderY: number;
  rows: PlannedRow[];
  summary: PlannedSummary | null;
}

export interface InvoiceLayoutPlan {
  title: string;
  headingText: string;
  numberLine: string;
  issuedLine: string;
  originalInvoiceLine: string | null;
  demoNoticeY: number;
  dividerY: number;
  metaStartY: number;
  reasonLines: string[];
  demoNotice: string;
  verifyUrl: string;
  footerLeft: string;
  pages: PlannedPage[];
  pageCount: number;
}
