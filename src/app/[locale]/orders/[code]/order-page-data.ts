import { eq } from 'drizzle-orm';
import QRCode from 'qrcode';
import { db } from '@/db/client';
import { raceDays, tickets, venues } from '@/db/schema';
import { env } from '@/env';
import { loadPrimaryRaceName } from '@/modules/invoicing';
import { getOrderView, type OrderView } from '@/modules/payments';
import { signTicket } from '@/modules/tickets';

export interface OrderPageData {
  order: OrderView;
  raceNameEn: string;
  raceNameJa: string | null;
  venueSlug: string;
  venueSurface: readonly ('turf' | 'dirt' | 'synthetic' | 'jump')[];
  venueDirection: 'left' | 'right' | 'straight';
  ticketQrUrls: Record<string, string>;
  hasDeclinedLatest: boolean;
  isLateOrMismatchRefund: boolean;
}

export async function loadOrderPageData(
  userId: string,
  code: string,
): Promise<OrderPageData | null> {
  const database = db();
  const order = await getOrderView(database, { userId, code });
  if (!order) return null;

  const fallbackVenue = {
    en: order.raceDay.venueNameEn,
    ja: order.raceDay.venueNameJa ?? order.raceDay.venueNameEn,
    vi: order.raceDay.venueNameEn,
  };
  const [primaryRace, venueRows, ticketRows] = await Promise.all([
    loadPrimaryRaceName(database, order.raceDay.id, fallbackVenue),
    database
      .select({ slug: venues.slug, surface: venues.surface, direction: venues.direction })
      .from(venues)
      .innerJoin(raceDays, eq(raceDays.venueId, venues.id))
      .where(eq(raceDays.id, order.raceDay.id)),
    database
      .select({ code: tickets.code, status: tickets.status, qrVersion: tickets.qrVersion })
      .from(tickets)
      .where(eq(tickets.orderId, order.id)),
  ]);

  const secret = env().TICKET_SECRET;
  const ticketQrUrls: Record<string, string> = {};
  await Promise.all(
    ticketRows
      .filter((t) => t.status === 'valid')
      .map(async (t) => {
        const payload = signTicket({ code: t.code, qrVersion: t.qrVersion }, secret);
        ticketQrUrls[t.code] = await QRCode.toDataURL(payload, {
          errorCorrectionLevel: 'M',
          margin: 4,
          width: 240,
          color: { dark: '#000000', light: '#FFFFFF' },
        });
      }),
  );

  const venue = venueRows[0];
  const hasDeclinedLatest = order.payments[0]?.status === 'declined';
  const isLateOrMismatchRefund = order.refunds.some(
    (r) => r.reason === 'late_payment' || r.reason === 'amount_mismatch',
  );

  return {
    order,
    raceNameEn: primaryRace.en,
    raceNameJa:
      primaryRace.ja === primaryRace.en || primaryRace.ja === order.raceDay.venueNameJa
        ? null
        : primaryRace.ja,
    venueSlug: venue?.slug ?? '',
    venueSurface: venue?.surface ?? ['dirt'],
    venueDirection: venue?.direction ?? 'left',
    ticketQrUrls,
    hasDeclinedLatest,
    isLateOrMismatchRefund,
  };
}
