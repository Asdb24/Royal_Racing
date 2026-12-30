import { asc, eq, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { invoices, orders, raceDays, seats, stands, tickets, users, venues } from '@/db/schema';
import { standDisplayName, type StandCode, type TrackDirection } from '@/lib/stand-names';
import { dispatchRaceAlertBatch } from '@/modules/alerts';
import { formatInvoiceMoney, loadPrimaryRaceNames, renderInvoicePdf, toLocalizedRaceName, type Locale } from '@/modules/invoicing';
import { type OutboxHandlers } from '@/modules/outbox';
import { dispatchRefundToGateway, getGateway, type PaymentGatewayRegistry } from '@/modules/payments';
import { bundleCalendar, maskTicketCode, ticketCalendar } from '@/modules/tickets';
import { handleRaceAlertMail } from './alert-mail-handler';
import { handleBallotExpiredMail, handleBallotLostMail, handleBallotWonMail } from './ballot-mail-handlers';
import { isSuppressedDemoEmail } from './guard';
import { lateRefundMail, orderPaidMail, ticketCancelledMail } from './order-templates';
import { handleResaleSoldMail } from './resale-mail-handlers';
import type { MailAttachment, Mailer } from './templates';
import {
  handleTransferAcceptedMail,
  handleTransferCancelledMail,
  handleTransferInviteMail,
  handleTransferRecalledMail,
  handleTransferReturnedMail,
} from './transfer-mail-handlers';
import {
  handleAdvanceWaitlist,
  handleWaitlistCancelledMail,
  handleWaitlistOfferMail,
  handleWaitlistSkippedMail,
} from './waitlist-mail-handlers';

export interface OutboxHandlerDeps {
  db: Db; mailer: Mailer; gateways: PaymentGatewayRegistry; siteUrl: string; verifySecret: string; authSecret: string;
}

interface PaidTicketCalendarRow {
  code: string;
  holderId: string | null;
  raceDayId: number;
  firstRaceAt: Date;
  venueNameEn: string;
  venueNameJa: string | null;
  venueRegion: string;
  venueTimezone: string;
  venueDirection: TrackDirection;
  row: string;
  number: number;
  standCode: StandCode;
  standKind: 'reserved' | 'general';
}

const localeUrl = (siteUrl: string, locale: Locale, pathname: string) =>
  `${siteUrl.replace(/\/+$/, '')}${locale === 'en' ? '' : `/${locale}`}${pathname}`;

async function buildPaidOrderAttachments(
  deps: OutboxHandlerDeps,
  order: { code: string; locale: Locale },
  inv: typeof invoices.$inferSelect | undefined,
  ownTickets: readonly PaidTicketCalendarRow[],
): Promise<MailAttachment[]> {
  const attachments: MailAttachment[] = [];
  if (inv) {
    const pdf = await renderInvoicePdf(
      { number: inv.number, kind: inv.kind, originalNumber: null, issuedAt: inv.issuedAt, snapshot: inv.snapshot },
      order.locale, { verifyBaseUrl: deps.siteUrl, verifySecret: deps.verifySecret },
    );
    attachments.push({ filename: `RoyalRacing-${inv.number}.pdf`, content: pdf, contentType: 'application/pdf' });
  }
  if (ownTickets.length > 0) {
    const byDay = new Map<number, PaidTicketCalendarRow>();
    for (const t of ownTickets) if (!byDay.has(t.raceDayId)) byDay.set(t.raceDayId, t);
    const raceNames = await loadPrimaryRaceNames(deps.db, [...byDay.keys()]);
    const events = [...byDay.values()].map((t) => {
      const venueLoc = { en: t.venueNameEn, ja: t.venueNameJa ?? t.venueNameEn, vi: t.venueNameEn };
      return {
        code: t.code, raceName: toLocalizedRaceName(raceNames.get(t.raceDayId), venueLoc),
        venueName: venueLoc, venueRegion: t.venueRegion, venueTimezone: t.venueTimezone,
        standName: standDisplayName(t.standCode, t.venueDirection),
        seatLabel: t.standKind === 'reserved' ? `${t.row}${t.number}` : null,
        startsAt: t.firstRaceAt, orderCode: order.code,
      };
    });
    const ics = events.length > 1 ? bundleCalendar({ orderCode: order.code, events }, order.locale) : ticketCalendar(events[0]!, order.locale);
    attachments.push({ filename: `RoyalRacing-${order.code}.ics`, content: ics, contentType: 'text/calendar; charset=utf-8' });
  }
  return attachments;
}

async function handleOrderPaidMail(deps: OutboxHandlerDeps, payload: Record<string, unknown>): Promise<void> {
  const orderId = Number(payload.orderId);
  const [order] = await deps.db.select({
    code: orders.code, userId: orders.userId, locale: orders.locale, currency: orders.currency, totalMinor: orders.totalMinor,
    userName: users.name, userEmail: users.email, onDate: raceDays.onDate,
    venueNameEn: venues.nameEn, venueNameJa: venues.nameJa,
  }).from(orders).innerJoin(users, eq(orders.userId, users.id)).innerJoin(raceDays, eq(orders.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id)).where(eq(orders.id, orderId));
  if (!order || isSuppressedDemoEmail(order.userEmail)) return;

  const [inv] = await deps.db.select().from(invoices).where(sql`${invoices.orderId} = ${orderId} AND ${invoices.kind} = 'invoice'`);
  const ticketRows = await deps.db.select({
    code: tickets.code, holderId: tickets.holderId, raceDayId: tickets.raceDayId, onDate: raceDays.onDate,
    firstRaceAt: raceDays.firstRaceAt, venueNameEn: venues.nameEn, venueNameJa: venues.nameJa,
    venueRegion: venues.region, venueTimezone: venues.timezone, venueDirection: venues.direction,
    row: seats.row, number: seats.number, standCode: stands.code, standKind: stands.kind,
  })
    .from(tickets).innerJoin(raceDays, eq(tickets.raceDayId, raceDays.id)).innerJoin(venues, eq(raceDays.venueId, venues.id))
    .innerJoin(seats, eq(tickets.seatId, seats.id)).innerJoin(stands, eq(seats.standId, stands.id))
    .where(eq(tickets.orderId, orderId)).orderBy(asc(raceDays.firstRaceAt), asc(tickets.id));
  const ownTickets = ticketRows.filter((t) => t.holderId === order.userId);
  const attachments = await buildPaidOrderAttachments(deps, order, inv, ownTickets);
  const uniqueDates = [...new Set(ticketRows.map((t) => t.onDate))];
  const content = orderPaidMail(order.locale, {
    name: order.userName, orderCode: order.code, invoiceNumber: inv?.number ?? '',
    totalFormatted: formatInvoiceMoney(order.totalMinor, order.currency, order.locale),
    venueName: order.locale === 'ja' ? (order.venueNameJa ?? order.venueNameEn) : order.venueNameEn,
    raceDate: order.onDate, ...(uniqueDates.length > 1 ? { raceDates: uniqueDates } : {}),
    ticketCodes: ticketRows.map((t) => (t.holderId === order.userId ? t.code : maskTicketCode(t.code))),
    ticketsUrl: localeUrl(deps.siteUrl, order.locale, '/tickets'),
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
  const ticketCodes = Array.isArray(payload.ticketCodes) ? payload.ticketCodes.filter((c): c is string => typeof c === 'string' && c.length > 0) : [];
  const content = ticketCancelledMail(order.locale, {
    name: order.userName, orderCode: order.code, ticketCode: String(payload.ticketCode ?? ''), ...(ticketCodes.length > 0 ? { ticketCodes } : {}),
    refundFormatted: formatInvoiceMoney(Number(payload.refundMinor ?? 0), currency, order.locale), adjustmentNumber, ticketsUrl: localeUrl(deps.siteUrl, order.locale, '/tickets'),
  });
  await deps.mailer.send({ to: order.userEmail, ...content, attachments });
}

export function createOutboxHandlers(deps: OutboxHandlerDeps): OutboxHandlers {
  return {
    order_paid_mail: (payload) => handleOrderPaidMail(deps, payload),
    late_refund_mail: (payload) => handleLateRefundMail(deps, payload),
    ticket_cancelled_mail: (payload) => handleTicketCancelledMail(deps, payload),
    transfer_invite_mail: (payload) => handleTransferInviteMail(deps, payload),
    transfer_accepted_mail: (payload) => handleTransferAcceptedMail(deps, payload),
    transfer_recalled_mail: (payload) => handleTransferRecalledMail(deps, payload),
    transfer_returned_mail: (payload) => handleTransferReturnedMail(deps, payload),
    transfer_cancelled_mail: (payload) => handleTransferCancelledMail(deps, payload),
    ballot_won_mail: (payload) => handleBallotWonMail(deps, payload),
    ballot_lost_mail: (payload) => handleBallotLostMail(deps, payload),
    ballot_expired_mail: (payload) => handleBallotExpiredMail(deps, payload),
    dispatch_race_alerts: async (payload) => {
      await dispatchRaceAlertBatch(deps.db, payload);
    },
    race_alert_mail: (payload) => handleRaceAlertMail(deps, payload),
    advance_waitlist: (payload) => handleAdvanceWaitlist(deps, payload),
    waitlist_offer_mail: (payload) => handleWaitlistOfferMail(deps, payload),
    waitlist_skipped_mail: (payload) => handleWaitlistSkippedMail(deps, payload),
    waitlist_cancelled_mail: (payload) => handleWaitlistCancelledMail(deps, payload),
    resale_sold_mail: (payload) => handleResaleSoldMail(deps, payload),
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
