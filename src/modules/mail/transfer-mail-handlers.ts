import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { users } from '@/db/schema';
import { standDisplayName, type StandCode, type TrackDirection } from '@/lib/stand-names';
import type { Locale } from '@/modules/invoicing';
import { isSealedTransferToken, unsealTransferToken } from '@/modules/tickets';
import { formatMailDateTime } from './format-datetime';
import { isSuppressedDemoEmail } from './guard';
import type { Mailer } from './templates';
import {
  transferAcceptedMail,
  transferCancelledMail,
  transferInviteMail,
  transferRecalledMail,
  transferReturnedMail,
  type TransferCancelledMailData,
} from './transfer-mails';

export interface TransferMailHandlerDeps {
  db: Db;
  mailer: Mailer;
  siteUrl: string;
  verifySecret: string;
}

const localeUrl = (siteUrl: string, locale: Locale, pathname: string) =>
  `${siteUrl.replace(/\/+$/, '')}${locale === 'en' ? '' : `/${locale}`}${pathname}`;

interface TicketMailContext {
  event: string;
  date: string;
  seat: string;
  venueTimezone: string;
  isDemo: boolean;
  fromUserId: string | null;
  orderLocale: Locale;
}

async function loadTicketMailContext(
  db: Db,
  ticketId: number,
  locale?: Locale,
): Promise<TicketMailContext | null> {
  const [row] = await queryRows<{
    on_date: string;
    venue_name_en: string;
    venue_name_ja: string | null;
    venue_timezone: string;
    direction: TrackDirection;
    stand_code: StandCode;
    stand_kind: 'reserved' | 'general';
    row: string;
    number: number;
    is_demo: boolean;
    from_user_id: string | null;
    order_locale: Locale;
  }>(
    db,
    sql`
      SELECT
        rd.on_date, v.name_en AS venue_name_en, v.name_ja AS venue_name_ja, v.timezone AS venue_timezone, v.direction,
        st.code AS stand_code, st.kind AS stand_kind, s.row, s.number,
        o.is_demo, o.user_id AS from_user_id, o.locale AS order_locale
      FROM tickets t
      JOIN orders o ON o.id = t.order_id
      JOIN order_items oi ON oi.id = t.order_item_id
      JOIN stands st ON st.id = oi.stand_id
      JOIN seats s ON s.id = t.seat_id
      JOIN race_days rd ON rd.id = t.race_day_id
      JOIN venues v ON v.id = rd.venue_id
      WHERE t.id = ${ticketId}
    `,
  );
  if (!row) return null;
  const resolvedLocale = locale ?? row.order_locale;
  const standName = standDisplayName(row.stand_code, row.direction)[resolvedLocale];
  const seat = row.stand_kind === 'reserved' ? `${standName} ${row.row}${Number(row.number)}` : standName;
  return {
    event: resolvedLocale === 'ja' ? (row.venue_name_ja ?? row.venue_name_en) : row.venue_name_en,
    date: row.on_date,
    seat,
    venueTimezone: row.venue_timezone,
    isDemo: Boolean(row.is_demo),
    fromUserId: row.from_user_id,
    orderLocale: row.order_locale,
  };
}

async function resolveTransferTicketId(db: Db, payload: Record<string, unknown>): Promise<number | null> {
  if (typeof payload.ticketId === 'number' && Number.isInteger(payload.ticketId)) return payload.ticketId;
  if (typeof payload.transferId === 'number' && Number.isInteger(payload.transferId)) {
    const [row] = await queryRows<{ ticket_id: number }>(
      db,
      sql`SELECT ticket_id FROM ticket_transfers WHERE id = ${payload.transferId}`,
    );
    return row ? Number(row.ticket_id) : null;
  }
  return null;
}

async function loadUserEmail(db: Db, userId: string): Promise<{ email: string; locale: Locale } | null> {
  const [user] = await db
    .select({ email: users.email, locale: users.locale })
    .from(users)
    .where(eq(users.id, userId));
  return user ?? null;
}

export async function handleTransferInviteMail(deps: TransferMailHandlerDeps, payload: Record<string, unknown>): Promise<void> {
  const transferId = Number(payload.transferId);
  if (!Number.isInteger(transferId) || transferId < 1 || !isSealedTransferToken(payload.sealedToken)) return;
  const [row] = await queryRows<{
    status: string; to_email: string; expires_at: Date | string; ticket_id: number; is_demo: boolean;
  }>(
    deps.db,
    sql`
      SELECT tt.status, tt.to_email, tt.expires_at, tt.ticket_id, o.is_demo
      FROM ticket_transfers tt
      JOIN tickets t ON t.id = tt.ticket_id
      JOIN orders o ON o.id = t.order_id
      WHERE tt.id = ${transferId}
        AND tt.status = 'pending'
        AND tt.expires_at > clock_timestamp()
    `,
  );
  if (!row || row.is_demo || isSuppressedDemoEmail(row.to_email)) return;
  const locale: Locale = payload.locale === 'ja' || payload.locale === 'vi' ? payload.locale : 'en';
  const ctx = await loadTicketMailContext(deps.db, Number(row.ticket_id), locale);
  if (!ctx || ctx.isDemo) return;
  const token = unsealTransferToken(payload.sealedToken, deps.verifySecret);
  const link = localeUrl(deps.siteUrl, locale, `/tickets/transfer/${token}`);
  const content = transferInviteMail(locale, {
    event: ctx.event,
    date: ctx.date,
    seat: ctx.seat,
    fromName: typeof payload.fromName === 'string' ? payload.fromName : 'Royal Racing',
    expires: formatMailDateTime(row.expires_at, ctx.venueTimezone, locale),
    link,
  });
  await deps.mailer.send({ to: row.to_email, ...content });
}

export async function handleTransferAcceptedMail(deps: TransferMailHandlerDeps, payload: Record<string, unknown>): Promise<void> {
  const recipient = payload.recipient === 'recipient' ? 'recipient' : 'sender';
  const userId = recipient === 'sender' ? String(payload.fromUserId ?? '') : String(payload.toUserId ?? '');
  if (!userId) return;
  const user = await loadUserEmail(deps.db, userId);
  const ticketId = await resolveTransferTicketId(deps.db, payload);
  if (!user || ticketId === null || isSuppressedDemoEmail(user.email)) return;
  const ctx = await loadTicketMailContext(deps.db, ticketId, user.locale);
  if (!ctx || ctx.isDemo) return;
  const content = transferAcceptedMail(user.locale, recipient, {
    event: ctx.event, date: ctx.date, seat: ctx.seat,
    ticketsUrl: localeUrl(deps.siteUrl, user.locale, '/tickets'),
  });
  await deps.mailer.send({ to: user.email, ...content });
}

export async function handleTransferRecalledMail(deps: TransferMailHandlerDeps, payload: Record<string, unknown>): Promise<void> {
  const toEmail = typeof payload.toEmail === 'string' ? payload.toEmail : '';
  const ticketId = await resolveTransferTicketId(deps.db, payload);
  if (!toEmail || ticketId === null || isSuppressedDemoEmail(toEmail)) return;
  const ctx = await loadTicketMailContext(deps.db, ticketId);
  if (!ctx || ctx.isDemo) return;
  await deps.mailer.send({ to: toEmail, ...transferRecalledMail(ctx.orderLocale, ctx) });
}

export async function handleTransferReturnedMail(deps: TransferMailHandlerDeps, payload: Record<string, unknown>): Promise<void> {
  const recipient = payload.recipient === 'recipient' ? 'recipient' : 'sender';
  const userId = String(payload.toUserId ?? '');
  const ticketId = await resolveTransferTicketId(deps.db, payload);
  if (!userId || ticketId === null) return;
  const user = await loadUserEmail(deps.db, userId);
  if (!user || isSuppressedDemoEmail(user.email)) return;
  const ctx = await loadTicketMailContext(deps.db, ticketId, user.locale);
  if (!ctx || ctx.isDemo) return;
  const content = transferReturnedMail(user.locale, recipient, {
    event: ctx.event, date: ctx.date, seat: ctx.seat,
    ticketsUrl: localeUrl(deps.siteUrl, user.locale, '/tickets'),
  });
  await deps.mailer.send({ to: user.email, ...content });
}

export async function handleTransferCancelledMail(deps: TransferMailHandlerDeps, payload: Record<string, unknown>): Promise<void> {
  const ticketId = await resolveTransferTicketId(deps.db, payload);
  if (ticketId === null) return;
  const recipient: TransferCancelledMailData['recipient'] =
    payload.recipient === 'holder' || payload.recipient === 'pending_recipient' ? payload.recipient : 'sender';
  const reason: TransferCancelledMailData['reason'] =
    payload.reason === 'declined' || payload.reason === 'expired' || payload.reason === 'admin'
      ? payload.reason
      : 'race_day_cancelled';

  let toEmail = typeof payload.toEmail === 'string' ? payload.toEmail : '';
  let locale: Locale | undefined;
  if (recipient === 'holder' && typeof payload.holderId === 'string') {
    const u = await loadUserEmail(deps.db, payload.holderId);
    if (!u) return;
    toEmail = u.email;
    locale = u.locale;
  } else if (recipient === 'sender') {
    const baseCtx = await loadTicketMailContext(deps.db, ticketId);
    if (!baseCtx?.fromUserId) return;
    const u = await loadUserEmail(deps.db, baseCtx.fromUserId);
    if (!u) return;
    toEmail = u.email;
    locale = u.locale;
  }
  if (!toEmail || isSuppressedDemoEmail(toEmail)) return;
  const ctx = await loadTicketMailContext(deps.db, ticketId, locale);
  if (!ctx || ctx.isDemo) return;
  const mailLocale = locale ?? ctx.orderLocale;
  await deps.mailer.send({ to: toEmail, ...transferCancelledMail(mailLocale, { event: ctx.event, date: ctx.date, seat: ctx.seat, reason, recipient }) });
}
