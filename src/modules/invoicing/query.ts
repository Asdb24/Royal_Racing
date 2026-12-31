import { eq, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { invoices, orders, users } from '@/db/schema';
import { isDemoMode } from '@/env';
import { isDemoAccountActive } from '@/lib/demo-active';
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
  const [actorRow] = await db
    .select({
      role: users.role,
      emailVerified: users.emailVerified,
      isDemo: users.isDemo,
      demoExpiresAt: users.demoExpiresAt,
      dbNow: sql<Date | string>`clock_timestamp()`,
    })
    .from(users)
    .where(eq(users.id, input.viewer.id));
  if (!actorRow || !isDemoAccountActive(actorRow, actorRow.dbNow)) {
    return null;
  }
  if (row.ownerId === input.viewer.id) {
    if (row.orderIsDemo && !isDemoMode()) return null;
  } else {
    if (actorRow.role !== 'admin' || !actorRow.emailVerified) {
      return null;
    }
    if (actorRow.isDemo && !row.orderIsDemo) {
      return null;
    }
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
