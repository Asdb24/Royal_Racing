import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { invoices, orders } from '@/db/schema';
import { isDemoMode } from '@/env';
import type { Currency, InvoiceKind } from './snapshot';
import { readInvoiceVerifyToken } from './verify';

export interface InvoiceVerificationView {
  number: string;
  kind: InvoiceKind;
  originalNumber: string | null;
  issuedAt: Date;
  totalMinor: number;
  currency: Currency;
  status: 'paid' | 'partially_refunded' | 'refunded';
}

export async function verifyInvoiceByToken(
  db: Db,
  input: { token: string; secret: string },
): Promise<InvoiceVerificationView | null> {
  const verified = readInvoiceVerifyToken(input.token, input.secret);
  if (!verified) return null;

  const [row] = await db
    .select({
      number: invoices.number,
      kind: invoices.kind,
      issuedAt: invoices.issuedAt,
      totalMinor: invoices.totalMinor,
      currency: invoices.currency,
      orderStatus: orders.status,
      orderIsDemo: orders.isDemo,
      snapshot: invoices.snapshot,
    })
    .from(invoices)
    .innerJoin(orders, eq(invoices.orderId, orders.id))
    .where(eq(invoices.number, verified.invoiceNumber));
  if (!row || (row.orderIsDemo && !isDemoMode())) return null;

  const liveStatus: InvoiceVerificationView['status'] =
    row.orderStatus === 'refunded'
      ? 'refunded'
      : row.orderStatus === 'partially_refunded'
        ? 'partially_refunded'
        : 'paid';

  // Public verification view: NEVER include buyer name, email, or billing address.
  return {
    number: row.number,
    kind: row.kind,
    originalNumber: row.kind === 'adjustment' ? (row.snapshot.originalInvoiceNumber ?? null) : null,
    issuedAt: row.issuedAt,
    totalMinor: row.totalMinor,
    currency: row.currency,
    status: liveStatus,
  };
}
