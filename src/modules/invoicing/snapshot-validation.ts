import type { z } from 'zod';

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_PATTERN.test(value)) return false;
  const parts = value.split('-').map(Number);
  const [y, m, d] = parts;
  if (y === undefined || m === undefined || d === undefined) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function validateSnapshotMath(
  data: {
    lines: Array<
      | { kind: 'ticket'; seatLabels: string[]; unitMinor: number; quantity: number; totalMinor: number }
      | { kind: 'add_on'; unitMinor: number; quantity: number; totalMinor: number }
    >;
    totals: { netMinor: number; taxMinor: number; totalMinor: number };
  },
  ctx: z.RefinementCtx,
): void {
  let lineSum = 0n;
  for (const [index, line] of data.lines.entries()) {
    if (line.kind === 'ticket' && line.seatLabels.length > 0 && line.seatLabels.length !== line.quantity) {
      ctx.addIssue({
        code: 'custom',
        path: ['lines', index, 'seatLabels'],
        message: 'seatLabels must be empty or match quantity',
      });
    }
    const expected = BigInt(line.unitMinor) * BigInt(line.quantity);
    if (expected !== BigInt(line.totalMinor)) {
      ctx.addIssue({
        code: 'custom',
        path: ['lines', index, 'totalMinor'],
        message: 'line totalMinor must equal unitMinor * quantity',
      });
    }
    lineSum += BigInt(line.totalMinor);
  }
  if (lineSum !== BigInt(data.totals.totalMinor)) {
    ctx.addIssue({
      code: 'custom',
      path: ['totals', 'totalMinor'],
      message: 'totals.totalMinor must equal sum of line totalMinor values',
    });
  }
  const splitSum = BigInt(data.totals.netMinor) + BigInt(data.totals.taxMinor);
  if (splitSum !== BigInt(data.totals.totalMinor)) {
    ctx.addIssue({
      code: 'custom',
      path: ['totals', 'taxMinor'],
      message: 'netMinor + taxMinor must equal totalMinor',
    });
  }
}

type InvoiceForKindCheck = {
  number: string;
  kind: 'invoice' | 'adjustment';
  originalNumber?: string | null;
  snapshot: {
    originalInvoiceNumber?: string;
    adjustmentReason?: unknown;
    lines: Array<{ unitMinor: number; totalMinor: number }>;
    totals: { netMinor: number; taxMinor: number; totalMinor: number };
  };
};

function validateStandardInvoice(inv: InvoiceForKindCheck, ctx: z.RefinementCtx): void {
  const { originalInvoiceNumber: snapOrig, adjustmentReason, lines, totals } = inv.snapshot;
  if (inv.originalNumber != null || snapOrig !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['originalNumber'],
      message: 'Standard invoices cannot reference an original invoice',
    });
  }
  if (adjustmentReason !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['snapshot', 'adjustmentReason'],
      message: 'Standard invoices cannot include adjustmentReason',
    });
  }
  const hasNegLine = lines.some((l) => l.totalMinor < 0 || l.unitMinor < 0);
  if (hasNegLine || totals.totalMinor < 0 || totals.netMinor < 0 || totals.taxMinor < 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['snapshot', 'totals', 'totalMinor'],
      message: 'Standard invoices cannot have negative amounts',
    });
  }
}

function validateAdjustmentInvoice(inv: InvoiceForKindCheck, ctx: z.RefinementCtx): void {
  const { originalInvoiceNumber: snapOrig, lines, totals } = inv.snapshot;
  const effectiveOrig = inv.originalNumber ?? snapOrig;
  if (!effectiveOrig) {
    ctx.addIssue({
      code: 'custom',
      path: ['originalNumber'],
      message: 'Adjustments require an original invoice number',
    });
  } else if (effectiveOrig === inv.number) {
    ctx.addIssue({
      code: 'custom',
      path: ['originalNumber'],
      message: 'Adjustment cannot reference itself as originalNumber',
    });
  } else if (inv.originalNumber && snapOrig && inv.originalNumber !== snapOrig) {
    ctx.addIssue({
      code: 'custom',
      path: ['snapshot', 'originalInvoiceNumber'],
      message: 'originalNumber must match snapshot.originalInvoiceNumber',
    });
  }
  const hasPosLine = lines.some((l) => l.totalMinor > 0 || l.unitMinor > 0);
  if (hasPosLine || totals.totalMinor > 0 || totals.netMinor > 0 || totals.taxMinor > 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['snapshot', 'totals', 'totalMinor'],
      message: 'Adjustments cannot have positive amounts',
    });
  }
}

export function validateInvoiceKind(inv: InvoiceForKindCheck, ctx: z.RefinementCtx): void {
  if (inv.kind === 'invoice') {
    validateStandardInvoice(inv, ctx);
    return;
  }
  validateAdjustmentInvoice(inv, ctx);
}
