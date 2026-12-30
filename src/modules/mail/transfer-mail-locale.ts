import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import type { Locale } from '@/modules/invoicing';

export function isMailLocale(value: unknown): value is Locale {
  return value === 'en' || value === 'ja' || value === 'vi';
}

export function readTransferId(payload: Record<string, unknown>): number | null {
  return typeof payload.transferId === 'number' && Number.isInteger(payload.transferId) && payload.transferId > 0
    ? payload.transferId
    : null;
}

export interface TransferRecord {
  ticketId: number;
  fromUserId: string | null;
  toEmail: string;
}

export function resolveTicketIdFromPayload(
  payload: Record<string, unknown>,
  transfer: TransferRecord | null,
): number | null {
  if (typeof payload.ticketId === 'number' && Number.isInteger(payload.ticketId)) return payload.ticketId;
  return transfer?.ticketId ?? null;
}

export async function resolveTransferTicketId(db: Db, payload: Record<string, unknown>): Promise<number | null> {
  if (typeof payload.ticketId === 'number' && Number.isInteger(payload.ticketId)) return payload.ticketId;
  const transferId = readTransferId(payload);
  if (transferId === null) return null;
  const transfer = await loadTransferRecord(db, transferId);
  return transfer?.ticketId ?? null;
}

export async function loadTransferRecord(db: Db, transferId: number): Promise<TransferRecord | null> {
  const [row] = await queryRows<{
    ticket_id: number;
    from_user_id: string | null;
    to_email: string;
  }>(
    db,
    sql`SELECT ticket_id, from_user_id, to_email FROM ticket_transfers WHERE id = ${transferId} LIMIT 1`,
  );
  if (!row) return null;
  return {
    ticketId: Number(row.ticket_id),
    fromUserId: row.from_user_id,
    toEmail: row.to_email,
  };
}

export interface ResolveRecipientLocaleOptions {
  payloadLocale?: unknown;
  transferId?: number | null;
  fallbackUserId?: string | null;
  orderLocale: Locale;
}

export async function resolveRecipientLocale(
  db: Db,
  toEmail: string,
  opts: ResolveRecipientLocaleOptions,
): Promise<Locale> {
  const [recipient] = await queryRows<{ locale: string }>(
    db,
    sql`SELECT locale FROM users WHERE lower(btrim(email)) = lower(btrim(${toEmail})) AND is_demo = false LIMIT 1`,
  );
  if (recipient && isMailLocale(recipient.locale)) {
    return recipient.locale;
  }

  if (isMailLocale(opts.payloadLocale)) {
    return opts.payloadLocale;
  }

  if (typeof opts.transferId === 'number' && Number.isInteger(opts.transferId) && opts.transferId > 0) {
    const [invite] = await queryRows<{ locale: string | null }>(
      db,
      sql`
        SELECT payload->>'locale' AS locale
        FROM outbox
        WHERE kind = 'transfer_invite_mail'::outbox_kind
          AND dedupe_key = ${`transfer_invite_mail:${opts.transferId}`}
        LIMIT 1
      `,
    );
    if (invite && isMailLocale(invite.locale)) {
      return invite.locale;
    }
  }

  if (opts.fallbackUserId) {
    const [sender] = await queryRows<{ locale: string }>(
      db,
      sql`SELECT locale FROM users WHERE id = ${opts.fallbackUserId} LIMIT 1`,
    );
    if (sender && isMailLocale(sender.locale)) {
      return sender.locale;
    }
  }

  return opts.orderLocale;
}
