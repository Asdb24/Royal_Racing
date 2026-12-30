import { asc, eq, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { invoices, orders, raceDays, seats, stands, tickets, users, venues } from '@/db/schema';
import { standDisplayName, type StandCode, type TrackDirection } from '@/lib/stand-names';
import { formatInvoiceMoney, loadPrimaryRaceName, renderInvoicePdf, type Locale } from '@/modules/invoicing';
import type { OutboxHandlers } from '@/modules/outbox';
import { dispatchRefundToGateway, getGateway, type PaymentGatewayRegistry } from '@/modules/payments';
import { ticketCalendar } from '@/modules/tickets';
import { isSuppressedDemoEmail } from './guard';
import { lateRefundMail, orderPaidMail, ticketCancelledMail } from './order-templates';
import type { MailAttachment, Mailer } from './templates';

export interface OutboxHandlerDeps {
  db: Db; mailer: Mailer; gateways: PaymentGatewayRegistry; siteUrl: string; verifySecret: string;
}

const localeUrl = (siteUrl: string, locale: Locale, pathname: string) =>
  `${siteUrl.replace(/\/+$/, '')}${locale === 'en' ? '' : `/${locale}`}${pathname}`;

async function buildPaidOrderAttachments(
  deps: OutboxHandlerDeps,
  order: { code: string; locale: Locale; raceDayId: number; firstRaceAt: Date; venueNameEn: string; venueNameJa: string | null; venueRegion: string; venueTimezone: string; venueDirection: TrackDirection },
  inv: typeof invoices.$inferSelect | undefined,
  firstTicket: { code: string; row: string; number: number; standCode: StandCode; standKind: 'reserved' | 'general' } | undefined,
): Promise<MailAttachment[]> {
  const attachments: MailAttachment[] = [];
  if (inv) {
    const pdf = await renderInvoicePdf(
      { number: inv.number, kind: inv.kind, originalNumber: null, issuedAt: inv.issuedAt, snapshot: inv.snapshot },
      order.locale, { verifyBaseUrl: deps.siteUrl, verifySecret: deps.verifySecret },
    );
    attachments.push({ filename: `RoyalRacing-${inv.number}.pdf`, content: pdf, contentType: 'application/pdf' });
  }
  if (firstTicket) {
    const venueLoc = { en: order.venueNameEn, ja: order.venueNameJa ?? order.venueNameEn, vi: order.venueNameEn };
    const raceLoc = await loadPrimaryRaceName(deps.db, order.raceDayId, venueLoc);
    const ics = ticketCalendar({
      code: firstTicket.code, raceName: raceLoc, venueName: venueLoc, venueRegion: order.venueRegion, venueTimezone: order.venueTimezone,
      standName: standDisplayName(firstTicket.standCode, order.venueDirection), seatLabel: firstTicket.standKind === 'reserved' ? `${firstTicket.row}${firstTicket.number}` : null,
      startsAt: order.firstRaceAt, orderCode: order.code,
    }, order.locale);
    attachments.push({ filename: `RoyalRacing-${order.code}.ics`, content: ics, contentType: 'text/calendar; charset=utf-8' });
  }
  return attachments;
}

async function handleOrderPaidMail(deps: OutboxHandlerDeps, payload: Record<string, unknown>): Promise<void> {
  const orderId = Number(payload.orderId);
  const [order] = await deps.db.select({
    code: orders.code, locale: orders.locale, currency: orders.currency, totalMinor: orders.totalMinor,
    raceDayId: orders.raceDayId, userName: users.name, userEmail: users.email, onDate: raceDays.onDate,
    firstRaceAt: raceDays.firstRaceAt, venueNameEn: venues.nameEn, venueNameJa: venues.nameJa,
    venueRegion: venues.region, venueTimezone: venues.timezone, venueDirection: venues.direction,
  }).from(orders).innerJoin(users, eq(orders.userId, users.id)).innerJoin(raceDays, eq(orders.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id)).where(eq(orders.id, orderId));
  if (!order || isSuppressedDemoEmail(order.userEmail)) return;

  const [inv] = await deps.db.select().from(invoices).where(sql`${invoices.orderId} = ${orderId} AND ${invoices.kind} = 'invoice'`);
  const ticketRows = await deps.db.select({ code: tickets.code, row: seats.row, number: seats.number, standCode: stands.code, standKind: stands.kind })
    .from(tickets).innerJoin(seats, eq(tickets.seatId, seats.id)).innerJoin(stands, eq(seats.standId, stands.id))
    .where(eq(tickets.orderId, orderId)).orderBy(asc(tickets.id));
  const attachments = await buildPaidOrderAttachments(deps, order, inv, ticketRows[0]);
  const content = orderPaidMail(order.locale, {
    name: order.userName, orderCode: order.code, invoiceNumber: inv?.number ?? '',
    totalFormatted: formatInvoiceMoney(order.totalMinor, order.currency, order.locale),
    venueName: order.locale === 'ja' ? (order.venueNameJa ?? order.venueNameEn) : order.venueNameEn,
    raceDate: order.onDate, ticketCodes: ticketRows.map((t) => t.code), ticketsUrl: localeUrl(deps.siteUrl, order.locale, '/tickets'),
  });
  await deps.mailer.send({ to: order.userEmail, ...content, attachments });
}

async function handleLateRefundMail(deps: OutboxHandlerDeps, payload: Record<string, unknown>): Promise<void> {
  const orderId = Number(payload.orderId);
  const [order] = await deps.db.select({ code: orders.code, locale: orders.locale, userName: users.name, userEmail: users.email })
    .from(orders).innerJoin(users, eq(orders.userId, users.id)).where(eq(orders.id, orderId));
  if (!order || isSuppressedDemoEmail(order.userEmail)) return;
  const currency = payload.currency === 'JPY' ? 'JPY' : 'USD';
  const content = lateRefundMail(order.locale, {
    name: order.userName, orderCode: order.code, amountFormatted: formatInvoiceMoney(Number(payload.amountMinor), currency, order.locale),
    reason: typeof payload.reason === 'string' ? payload.reason : 'seats_taken', ordersUrl: localeUrl(deps.siteUrl, order.locale, `/orders/${order.code}`),
  });
  await deps.mailer.send({ to: order.userEmail, ...content });
}

async function handleTicketCancelledMail(deps: OutboxHandlerDeps, payload: Record<string, unknown>): Promise<void> {
  const orderId = Number(payload.orderId);
  const [order] = await deps.db.select({ code: orders.code, locale: orders.locale, userName: users.name, userEmail: users.email })
    .from(orders).innerJoin(users, eq(orders.userId, users.id)).where(eq(orders.id, orderId));
  if (!order || isSuppressedDemoEmail(order.userEmail)) return;
  const attachments: MailAttachment[] = [];
  let adjustmentNumber: string | null = null;
  if (typeof payload.adjustmentId === 'number') {
    const [adj] = await deps.db.select().from(invoices).where(eq(invoices.id, payload.adjustmentId));
    if (adj) {
      adjustmentNumber = adj.number;
      const pdf = await renderInvoicePdf(
        { number: adj.number, kind: adj.kind, originalNumber: adj.snapshot.originalInvoiceNumber ?? null, issuedAt: adj.issuedAt, snapshot: adj.snapshot },
        order.locale, { verifyBaseUrl: deps.siteUrl, verifySecret: deps.verifySecret },
      );
      attachments.push({ filename: `RoyalRacing-${adj.number}.pdf`, content: pdf, contentType: 'application/pdf' });
    }
  }
  const currency = payload.currency === 'JPY' ? 'JPY' : 'USD';
  const content = ticketCancelledMail(order.locale, {
    name: order.userName, orderCode: order.code, ticketCode: String(payload.ticketCode ?? ''),
    refundFormatted: formatInvoiceMoney(Number(payload.refundMinor ?? 0), currency, order.locale), adjustmentNumber, ticketsUrl: localeUrl(deps.siteUrl, order.locale, '/tickets'),
  });
  await deps.mailer.send({ to: order.userEmail, ...content, attachments });
}

export function createOutboxHandlers(deps: OutboxHandlerDeps): OutboxHandlers {
  return {
    order_paid_mail: (payload) => handleOrderPaidMail(deps, payload),
    late_refund_mail: (payload) => handleLateRefundMail(deps, payload),
    ticket_cancelled_mail: (payload) => handleTicketCancelledMail(deps, payload),
    send_refund: async (payload) => {
      await dispatchRefundToGateway(deps.db, deps.gateways, {
        refundId: Number(payload.refundId), attempt: typeof payload.attempt === 'number' ? payload.attempt : undefined,
      });
    },
    expire_payment: async (payload) => {
      const gatewayId = payload.gateway === 'stripe' ? 'stripe' : 'simulator';
      const ref = typeof payload.gatewayRef === 'string' ? payload.gatewayRef : '';
      if (!ref || ref.startsWith('pending:')) return;
      const gw = getGateway(deps.gateways, gatewayId);
      if (!gw) throw new Error(`Gateway "${gatewayId}" unavailable to expire payment`);
      await gw.expire(ref);
    },
  };
}
