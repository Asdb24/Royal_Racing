import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';

export interface AllocatedInvoiceNumber {
  number: string;
  year: number;
  seq: number;
}

export const MAX_INVOICE_SEQ = 999_999;
export const INVOICE_COUNTER_LOCK_KEY = 7281915;

export function formatInvoiceNumber(year: number, seq: number): string {
  if (!Number.isInteger(seq) || seq <= 0 || seq > MAX_INVOICE_SEQ) {
    throw new RangeError(`Invoice sequence out of supported range (1..${MAX_INVOICE_SEQ}): ${seq}`);
  }
  return `RR-${String(year).padStart(4, '0')}-${String(seq).padStart(6, '0')}`;
}

export async function allocateInvoiceNumber(
  tx: Db,
  issuedAt: Date,
): Promise<AllocatedInvoiceNumber> {
  const year = issuedAt.getUTCFullYear();
  if (!Number.isInteger(year) || year < 2000 || year > 9999) {
    throw new RangeError(`Invoice year out of supported range: ${year}`);
  }
  // Shared lock blocks resetInvoiceCounterIfEmpty (exclusive) while allowing concurrent allocations.
  await tx.execute(sql`SELECT pg_advisory_xact_lock_shared(${INVOICE_COUNTER_LOCK_KEY})`);
  const rows = await queryRows<{ last: number }>(
    tx,
    sql`
      INSERT INTO invoice_counters (year, last)
      VALUES (${year}::int, 1)
      ON CONFLICT (year) DO UPDATE
        SET last = invoice_counters.last + 1
      RETURNING last
    `,
  );
  const seq = Number(rows[0]!.last);
  return { number: formatInvoiceNumber(year, seq), year, seq };
}
