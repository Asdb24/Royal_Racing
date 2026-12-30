import { eq, inArray } from 'drizzle-orm';
import QRCode from 'qrcode';
import { db } from '@/db/client';
import { invoices, orders, raceDays, tickets, venues } from '@/db/schema';
import { env } from '@/env';
import { getLimits } from '@/modules/booking';
import { loadPrimaryRaceNames } from '@/modules/invoicing';
import { listUserResaleListings, type SellerResaleListing } from '@/modules/resale';
import {
  listOutgoingTransfers,
  listTickets,
  type OutgoingTransferItem,
  type UserTicketItem,
} from '@/modules/tickets';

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
  canReturn: boolean;
  activeResaleHoldExpiresAt?: Date | null;
  salesCloseAt?: Date;
  salesCloseMinutes?: number;
}

export interface EnrichedOutgoingTransferItem extends OutgoingTransferItem {
  raceNameEn: string;
  raceNameJa: string | null;
  venueDirection: 'left' | 'right' | 'straight';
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

async function loadReturnableTicketIds(
  database: ReturnType<typeof db>,
  items: readonly UserTicketItem[],
  nowMs: number,
): Promise<Set<number>> {
  const candidateIds = items
    .filter(
      (item) =>
        !item.isOriginalBuyer &&
        item.status === 'valid' &&
        item.raceDayStatus !== 'cancelled' &&
        item.raceDayStatus !== 'finished' &&
        item.firstRaceAt.getTime() > nowMs,
    )
    .map((item) => item.id);
  const allowed = new Set<number>();
  if (candidateIds.length === 0) return allowed;
  const rows = await database
    .select({ id: tickets.id, buyerId: orders.userId })
    .from(tickets)
    .innerJoin(orders, eq(orders.id, tickets.orderId))
    .where(inArray(tickets.id, candidateIds));
  for (const row of rows) {
    if (row.buyerId !== null) allowed.add(row.id);
  }
  return allowed;
}

async function enrichOutgoingTransfers(
  database: ReturnType<typeof db>,
  outgoing: readonly OutgoingTransferItem[],
): Promise<EnrichedOutgoingTransferItem[]> {
  if (outgoing.length === 0) return [];
  const dayIds = [...new Set(outgoing.map((item) => item.raceDayId))];
  const [raceNames, venueRows] = await Promise.all([
    loadPrimaryRaceNames(database, dayIds),
    database
      .select({ raceDayId: raceDays.id, direction: venues.direction })
      .from(raceDays)
      .innerJoin(venues, eq(venues.id, raceDays.venueId))
      .where(inArray(raceDays.id, dayIds)),
  ]);
  const dirByDay = new Map(venueRows.map((v) => [v.raceDayId, v.direction]));
  return outgoing.map((item) => {
    const primary = raceNames.get(item.raceDayId);
    return {
      ...item,
      raceNameEn: primary?.nameEn ?? item.venueNameEn,
      raceNameJa: primary?.nameJa ?? item.venueNameJa,
      venueDirection: dirByDay.get(item.raceDayId) ?? 'left',
    };
  });
}

async function enrichHeldTickets(
  database: ReturnType<typeof db>,
  items: readonly UserTicketItem[],
  nowMs: number,
  salesCloseMinutes: number,
  activeListingsByCode: ReadonlyMap<string, SellerResaleListing>,
): Promise<EnrichedTicketItem[]> {
  const raceDayIds = [...new Set(items.map((t) => t.raceDayId))];
  const invoiceNumbers = [...new Set(items.flatMap((t) => t.invoiceNumbers))];

  const [venueRows, invoiceRows, qrByCode, returnableIds] = await Promise.all([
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
      ? database
          .select({ number: invoices.number, kind: invoices.kind })
          .from(invoices)
          .where(inArray(invoices.number, invoiceNumbers))
      : Promise.resolve([]),
    buildQrMap(items),
    loadReturnableTicketIds(database, items, nowMs),
  ]);

  const venueByDay = new Map(venueRows.map((v) => [v.raceDayId, v]));
  const kindByNumber = new Map(invoiceRows.map((i) => [i.number, i.kind]));
  return items.map((item) => {
    const venue = venueByDay.get(item.raceDayId);
    const activeListing = activeListingsByCode.get(item.code);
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
      canReturn: returnableIds.has(item.id),
      activeResaleId: item.activeResaleId ?? activeListing?.id ?? null,
      activeResaleStatus:
        item.activeResaleStatus ??
        (activeListing?.status === 'listed' || activeListing?.status === 'held' ? activeListing.status : null),
      activeResaleAskMinor: item.activeResaleAskMinor ?? activeListing?.askPriceMinor ?? null,
      activeResaleHoldExpiresAt: activeListing?.holdExpiresAt ?? null,
      salesCloseAt: new Date(item.firstRaceAt.getTime() - salesCloseMinutes * 60_000),
      salesCloseMinutes,
    };
  });
}

export async function loadTicketsPageData(userId: string): Promise<{
  tickets: EnrichedTicketItem[];
  outgoingTransfers: EnrichedOutgoingTransferItem[];
  nowIso: string;
}> {
  const database = db();
  const now = new Date();
  const secret = env().TICKET_SECRET;
  const [items, rawOutgoing, limits, userListings] = await Promise.all([
    listTickets(database, userId, { ticketSecret: secret }),
    listOutgoingTransfers(database, userId),
    getLimits(database),
    listUserResaleListings(database, userId),
  ]);
  const outgoingTransfers = await enrichOutgoingTransfers(database, rawOutgoing);
  if (items.length === 0) {
    return { tickets: [], outgoingTransfers, nowIso: now.toISOString() };
  }
  const activeListingsByCode = new Map(
    userListings
      .filter((l) => l.status === 'listed' || l.status === 'held')
      .map((l) => [l.ticketCode, l]),
  );
  const tickets = await enrichHeldTickets(database, items, now.getTime(), limits.salesCloseMinutes, activeListingsByCode);
  return { nowIso: now.toISOString(), outgoingTransfers, tickets };
}

export async function loadTicketForTransferPage(
  userId: string,
  ticketCode: string,
): Promise<{ ticket: EnrichedTicketItem; nowIso: string } | null> {
  if (!/^T[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{11}$/.test(ticketCode)) return null;
  const data = await loadTicketsPageData(userId);
  const ticket = data.tickets.find((item) => item.code === ticketCode);
  return ticket ? { ticket, nowIso: data.nowIso } : null;
}

export async function loadTicketForSellPage(
  userId: string,
  ticketCode: string,
): Promise<{ ticket: EnrichedTicketItem; nowIso: string } | null> {
  return loadTicketForTransferPage(userId, ticketCode.trim().toUpperCase());
}
