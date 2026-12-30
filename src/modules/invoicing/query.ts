import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { invoices, orders } from '@/db/schema';
import { INVOICE_NUMBER_PATTERN, type Invoice } from './snapshot';

export interface InvoiceViewer {
  id: string;
  role: 'customer' | 'gate' | 'admin';
  isDemo?: boolean;
}

export async function getInvoiceForViewer(
  db: Db,
  input: { number: string; viewer: InvoiceViewer },
): Promise<Invoice | null> {
  if (!INVOICE_NUMBER_PATTERN.test(input.number)) return null;

  const [row] = await db
    .select({
      number: invoices.number,
      kind: invoices.kind,
      originalId: invoices.originalId,
      issuedAt: invoices.issuedAt,
      snapshot: invoices.snapshot,
      ownerId: orders.userId,
      orderIsDemo: orders.isDemo,
    })
    .from(invoices)
    .innerJoin(orders, eq(invoices.orderId, orders.id))
    .where(eq(invoices.number, input.number));

  if (!row) return null;
  if (input.viewer.role !== 'admin' && row.ownerId !== input.viewer.id) {
    return null;
  }
  if (input.viewer.role === 'admin' && input.viewer.isDemo === true && !row.orderIsDemo) {
    return null;
  }

  let originalNumber: string | null = row.snapshot.originalInvoiceNumber ?? null;
  if (row.kind === 'adjustment' && row.originalId !== null && !originalNumber) {
    const [orig] = await db
      .select({ number: invoices.number })
      .from(invoices)
      .where(eq(invoices.id, row.originalId));
    originalNumber = orig?.number ?? null;
  }

  return {
    number: row.number,
    kind: row.kind,
    originalNumber,
    issuedAt: row.issuedAt,
    snapshot: row.snapshot,
  };
}
