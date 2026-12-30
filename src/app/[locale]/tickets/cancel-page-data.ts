import { eq } from 'drizzle-orm';
import { db, type Db } from '@/db/client';
import { raceDays, venues } from '@/db/schema';
import { env } from '@/env';
import { listTickets } from '@/modules/tickets';
import type { EnrichedTicketItem } from './ticket-page-data';

const TICKET_CODE_RE = /^T[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{11}$/;

export function isValidTicketCode(raw: string): boolean {
  return TICKET_CODE_RE.test(raw);
}

export async function loadTicketForCancelPageWithDb(
  database: Db,
  userId: string,
  ticketCode: string,
  ticketSecret: string,
): Promise<EnrichedTicketItem | null> {
  if (!isValidTicketCode(ticketCode)) return null;
  const items = await listTickets(database, userId, { ticketSecret });
  const item = items.find((entry) => entry.code === ticketCode);
  if (!item) return null;

  const [venue] = await database
    .select({
      refundPolicy: raceDays.refundPolicy,
      venueSlug: venues.slug,
      surface: venues.surface,
      direction: venues.direction,
    })
    .from(raceDays)
    .innerJoin(venues, eq(venues.id, raceDays.venueId))
    .where(eq(raceDays.id, item.raceDayId));

  return {
    ...item,
    venueSlug: venue?.venueSlug ?? '',
    venueSurface: venue?.surface ?? ['dirt'],
    venueDirection: venue?.direction ?? 'left',
    partialBeforeHours: venue?.refundPolicy.partialBeforeHours ?? 48,
    qrDataUrl: null,
    invoiceLinks: [],
    canReturn: false,
  };
}

export async function loadTicketForCancelPage(
  userId: string,
  ticketCode: string,
): Promise<EnrichedTicketItem | null> {
  return loadTicketForCancelPageWithDb(db(), userId, ticketCode, env().TICKET_SECRET);
}
