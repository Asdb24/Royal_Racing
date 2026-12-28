import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';

export interface AllocatedInvoiceNumber {
  number: string;
  year: number;
  seq: number;
}

export function formatInvoiceNumber(year: number, seq: number): string {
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
