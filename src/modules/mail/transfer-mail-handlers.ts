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
  loadTransferRecord,
  readTransferId,
  resolveRecipientLocale,
  resolveTicketIdFromPayload,
  resolveTransferTicketId,
  type TransferRecord,
} from './transfer-mail-locale';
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

interface TicketMailRow {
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
}

interface TicketMailContext {
  event: string;
  date: string;
  seat: string;
  venueTimezone: string;
  isDemo: boolean;
  fromUserId: string | null;
  orderLocale: Locale;
}

async function loadTicketMailRow(db: Db, ticketId: number): Promise<TicketMailRow | null> {
  const [row] = await queryRows<TicketMailRow>(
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
  return row ?? null;
}

function formatTicketMailContext(row: TicketMailRow, locale: Locale): TicketMailContext {
  const standName = standDisplayName(row.stand_code, row.direction)[locale];
  const seat = row.stand_kind === 'reserved' ? `${standName} ${row.row}${Number(row.number)}` : standName;
  return {
    event: locale === 'ja' ? (row.venue_name_ja ?? row.venue_name_en) : row.venue_name_en,
    date: row.on_date,
    seat,
    venueTimezone: row.venue_timezone,
    isDemo: Boolean(row.is_demo),
    fromUserId: row.from_user_id,
    orderLocale: row.order_locale,
  };
}

async function loadUserEmail(db: Db, userId: string): Promise<{ email: string; locale: Locale } | null> {
  const [user] = await db
    .select({ email: users.email, locale: users.locale })
    .from(users)
    .where(eq(users.id, userId));
  return user ?? null;
}

async function resolveCancelledTarget(
  db: Db,
  payload: Record<string, unknown>,
  recipient: TransferCancelledMailData['recipient'],
  transferId: number | null,
  transfer: TransferRecord | null,
  raw: TicketMailRow,
): Promise<{ toEmail: string; locale: Locale } | null> {
  if (recipient === 'holder') {
    if (typeof payload.holderId !== 'string') return null;
    const u = await loadUserEmail(db, payload.holderId);
    return u ? { toEmail: u.email, locale: u.locale } : null;
  }
  if (recipient === 'sender') {
    const senderId = transfer?.fromUserId ?? raw.from_user_id;
    if (!senderId) return null;
    const u = await loadUserEmail(db, senderId);
    return u ? { toEmail: u.email, locale: u.locale } : null;
  }
  const payloadEmail = typeof payload.toEmail === 'string' && payload.toEmail.trim() ? payload.toEmail.trim() : '';
  const toEmail = payloadEmail || transfer?.toEmail || '';
  if (!toEmail || isSuppressedDemoEmail(toEmail)) return null;
  const locale = await resolveRecipientLocale(db, toEmail, {
    payloadLocale: payload.locale,
    transferId,
    fallbackUserId: transfer?.fromUserId ?? raw.from_user_id,
    orderLocale: raw.order_locale,
  });
  return { toEmail, locale };
}

export async function handleTransferInviteMail(deps: TransferMailHandlerDeps, payload: Record<string, unknown>): Promise<void> {
  const transferId = Number(payload.transferId);
  if (!Number.isInteger(transferId) || transferId < 1 || !isSealedTransferToken(payload.sealedToken)) return;
  const [row] = await queryRows<{
    status: string; to_email: string; expires_at: Date | string; ticket_id: number; from_user_id: string | null; is_demo: boolean;
  }>(
    deps.db,
    sql`
      SELECT tt.status, tt.to_email, tt.expires_at, tt.ticket_id, tt.from_user_id, o.is_demo
      FROM ticket_transfers tt
      JOIN tickets t ON t.id = tt.ticket_id
      JOIN orders o ON o.id = t.order_id
      WHERE tt.id = ${transferId}
        AND tt.status = 'pending'
        AND tt.expires_at > clock_timestamp()
    `,
  );
  if (!row || row.is_demo || isSuppressedDemoEmail(row.to_email)) return;
  const raw = await loadTicketMailRow(deps.db, Number(row.ticket_id));
  if (!raw || raw.is_demo) return;
  const locale = await resolveRecipientLocale(deps.db, row.to_email, {
    payloadLocale: payload.locale,
    transferId,
    fallbackUserId: row.from_user_id,
    orderLocale: raw.order_locale,
  });
  const ctx = formatTicketMailContext(raw, locale);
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
  const raw = await loadTicketMailRow(deps.db, ticketId);
  if (!raw || raw.is_demo) return;
  const ctx = formatTicketMailContext(raw, user.locale);
  const content = transferAcceptedMail(user.locale, recipient, {
    event: ctx.event, date: ctx.date, seat: ctx.seat,
    ticketsUrl: localeUrl(deps.siteUrl, user.locale, '/tickets'),
  });
  await deps.mailer.send({ to: user.email, ...content });
}

export async function handleTransferRecalledMail(deps: TransferMailHandlerDeps, payload: Record<string, unknown>): Promise<void> {
  const transferId = readTransferId(payload);
  const transfer = transferId ? await loadTransferRecord(deps.db, transferId) : null;
  const payloadEmail = typeof payload.toEmail === 'string' && payload.toEmail.trim() ? payload.toEmail.trim() : '';
  const toEmail = payloadEmail || transfer?.toEmail || '';
  const ticketId = resolveTicketIdFromPayload(payload, transfer);
  if (!toEmail || ticketId === null || isSuppressedDemoEmail(toEmail)) return;
  const raw = await loadTicketMailRow(deps.db, ticketId);
  if (!raw || raw.is_demo) return;
  const locale = await resolveRecipientLocale(deps.db, toEmail, {
    payloadLocale: payload.locale,
    transferId,
    fallbackUserId: transfer?.fromUserId ?? raw.from_user_id,
    orderLocale: raw.order_locale,
  });
  const ctx = formatTicketMailContext(raw, locale);
  await deps.mailer.send({ to: toEmail, ...transferRecalledMail(locale, ctx) });
}

export async function handleTransferReturnedMail(deps: TransferMailHandlerDeps, payload: Record<string, unknown>): Promise<void> {
  const recipient = payload.recipient === 'recipient' ? 'recipient' : 'sender';
  const userId = String(payload.toUserId ?? '');
  const ticketId = await resolveTransferTicketId(deps.db, payload);
  if (!userId || ticketId === null) return;
  const user = await loadUserEmail(deps.db, userId);
  if (!user || isSuppressedDemoEmail(user.email)) return;
  const raw = await loadTicketMailRow(deps.db, ticketId);
  if (!raw || raw.is_demo) return;
  const ctx = formatTicketMailContext(raw, user.locale);
  const content = transferReturnedMail(user.locale, recipient, {
    event: ctx.event, date: ctx.date, seat: ctx.seat,
    ticketsUrl: localeUrl(deps.siteUrl, user.locale, '/tickets'),
  });
  await deps.mailer.send({ to: user.email, ...content });
}

export async function handleTransferCancelledMail(deps: TransferMailHandlerDeps, payload: Record<string, unknown>): Promise<void> {
  const transferId = readTransferId(payload);
  const transfer = transferId ? await loadTransferRecord(deps.db, transferId) : null;
  const ticketId = resolveTicketIdFromPayload(payload, transfer);
  if (ticketId === null) return;
  const raw = await loadTicketMailRow(deps.db, ticketId);
  if (!raw || raw.is_demo) return;
  const recipient: TransferCancelledMailData['recipient'] =
    payload.recipient === 'holder' || payload.recipient === 'pending_recipient' ? payload.recipient : 'sender';
  const reason: TransferCancelledMailData['reason'] =
    payload.reason === 'declined' || payload.reason === 'expired' || payload.reason === 'admin'
      ? payload.reason
      : 'race_day_cancelled';

  const target = await resolveCancelledTarget(deps.db, payload, recipient, transferId, transfer, raw);
  if (!target || !target.toEmail || isSuppressedDemoEmail(target.toEmail)) return;
  const ctx = formatTicketMailContext(raw, target.locale);
  await deps.mailer.send({
    to: target.toEmail,
    ...transferCancelledMail(target.locale, { event: ctx.event, date: ctx.date, seat: ctx.seat, reason, recipient }),
  });
}
