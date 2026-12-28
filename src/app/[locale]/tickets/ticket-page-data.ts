import { eq, inArray } from 'drizzle-orm';
import QRCode from 'qrcode';
import { db } from '@/db/client';
import { invoices, raceDays, venues } from '@/db/schema';
import { env } from '@/env';
import { listTickets, type UserTicketItem } from '@/modules/tickets';

export interface TicketInvoiceLink {
  number: string;
  kind: 'invoice' | 'adjustment';
}

export interface EnrichedTicketItem extends UserTicketItem {
  venueSlug: string;
  venueSurface: readonly ('turf' | 'dirt' | 'synthetic' | 'jump')[];
  venueDirection: 'left' | 'right' | 'straight';
  partialBeforeHours: number;
  qrDataUrl: string | null;
  invoiceLinks: TicketInvoiceLink[];
}

async function buildQrMap(items: readonly UserTicketItem[]): Promise<Map<string, string | null>> {
  const entries = await Promise.all(
    items.map(async (item) => {
      if (item.status !== 'valid' || !item.qrPayload) {
        return [item.code, null] as const;
      }
      const dataUrl = await QRCode.toDataURL(item.qrPayload, {
        errorCorrectionLevel: 'M',
        margin: 4,
        width: 360,
        color: { dark: '#000000', light: '#FFFFFF' },
      });
      return [item.code, dataUrl] as const;
    }),
  );
  return new Map(entries);
}

export async function loadTicketsPageData(userId: string): Promise<{
  tickets: EnrichedTicketItem[];
  nowIso: string;
}> {
  const database = db();
  const now = new Date();
  const secret = env().TICKET_SECRET;
  const items = await listTickets(database, userId, { ticketSecret: secret, now });
  if (items.length === 0) return { tickets: [], nowIso: now.toISOString() };

  const raceDayIds = [...new Set(items.map((t) => t.raceDayId))];
  const invoiceNumbers = [...new Set(items.flatMap((t) => t.invoiceNumbers))];

  const [venueRows, invoiceRows, qrByCode] = await Promise.all([
    database
      .select({
        raceDayId: raceDays.id,
        refundPolicy: raceDays.refundPolicy,
        venueSlug: venues.slug,
        surface: venues.surface,
        direction: venues.direction,
      })
      .from(raceDays)
      .innerJoin(venues, eq(venues.id, raceDays.venueId))
      .where(inArray(raceDays.id, raceDayIds)),
    invoiceNumbers.length > 0
      ? database.select({ number: invoices.number, kind: invoices.kind }).from(invoices).where(inArray(invoices.number, invoiceNumbers))
      : Promise.resolve([]),
    buildQrMap(items),
  ]);

  const venueByDay = new Map(venueRows.map((v) => [v.raceDayId, v]));
  const kindByNumber = new Map(invoiceRows.map((i) => [i.number, i.kind]));
  return {
    nowIso: now.toISOString(),
    tickets: items.map((item) => {
      const venue = venueByDay.get(item.raceDayId);
      return {
        ...item,
        venueSlug: venue?.venueSlug ?? '',
        venueSurface: venue?.surface ?? ['dirt'],
        venueDirection: venue?.direction ?? 'left',
        partialBeforeHours: venue?.refundPolicy.partialBeforeHours ?? 48,
        qrDataUrl: qrByCode.get(item.code) ?? null,
        invoiceLinks: item.invoiceNumbers.map((num) => ({
          number: num,
          kind: kindByNumber.get(num) ?? 'invoice',
        })),
      };
    }),
  };
}
