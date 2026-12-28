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
  descX: A4_PAGE.margin + 6,
  descW: 266,
  unitX: A4_PAGE.margin + 278,
  unitW: 76,
  qtyX: A4_PAGE.margin + 362,
  qtyW: 48,
  amountX: A4_PAGE.margin + 418,
  amountW: A4_PAGE.contentWidth - 418 - 6,
};

export interface MetaLine {
  text: string;
  link?: string;
}

export interface MetaColumn {
  heading: string;
  lines: MetaLine[];
  x: number;
  width: number;
}

export interface ReasonBlock {
  y: number;
  height: number;
  lines: string[];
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
  verifyDividerY: number;
  qrBoxSize: number;
  qrX: number;
  qrY: number;
  qrCaptionLines: string[];
  verifyUrlText: string;
  verifyUrlY: number;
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
  demoBadgeWidth: number;
  dividerY: number;
  reasonBlock: ReasonBlock | null;
  metaStartY: number;
  columns: TableColumns;
  demoNotice: string;
  verifyUrl: string;
  footerLeft: string;
  pages: PlannedPage[];
  pageCount: number;
}
