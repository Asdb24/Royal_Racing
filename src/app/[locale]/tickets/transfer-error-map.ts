import { after } from 'next/server';
import { db } from '@/db/client';
import { env } from '@/env';
import { createOutboxHandlers, createSmtpMailer } from '@/modules/mail';
import { collectSecretsToRedact, runOutbox } from '@/modules/outbox';
import { buildPaymentGateways } from '@/modules/payments';
import type {
  AcceptTransferError,
  CreateTransferError,
  DeclineTransferError,
  RecallTransferError,
  ReturnTransferredTicketError,
} from '@/modules/tickets';

export type TransferAnyError =
  | CreateTransferError
  | AcceptTransferError
  | RecallTransferError
  | DeclineTransferError
  | ReturnTransferredTicketError
  | 'RATE_LIMITED'
  | 'GENERIC';

export type TransferErrorMessageKey =
  | 'INVALID_EMAIL'
  | 'SELF_TRANSFER'
  | 'EMAIL_NOT_VERIFIED'
  | 'EMAIL_MISMATCH'
  | 'FORBIDDEN'
  | 'BUNDLE_TICKET_NOT_TRANSFERABLE'
  | 'TICKET_ON_RESALE'
  | 'TRANSFER_PENDING'
  | 'TRANSFER_EXPIRED'
  | 'TRANSFER_NOT_PENDING'
  | 'RECIPIENT_LIMIT_EXCEEDED'
  | 'ORIGINAL_BUYER_LIMIT_EXCEEDED'
  | 'ORIGINAL_BUYER_DELETED'
  | 'RACE_DAY_CLOSED'
  | 'TICKET_NOT_VALID'
  | 'TICKET_TRANSFERRED'
  | 'SENDER_NO_LONGER_OWNER'
  | 'RATE_LIMITED'
  | 'NOT_FOUND'
  | 'GENERIC';

const KNOWN_ERROR_KEYS = new Set<string>([
  'INVALID_EMAIL',
  'SELF_TRANSFER',
  'EMAIL_NOT_VERIFIED',
  'EMAIL_MISMATCH',
  'FORBIDDEN',
  'BUNDLE_TICKET_NOT_TRANSFERABLE',
  'TICKET_ON_RESALE',
  'TRANSFER_PENDING',
  'TRANSFER_EXPIRED',
  'TRANSFER_NOT_PENDING',
  'RECIPIENT_LIMIT_EXCEEDED',
  'ORIGINAL_BUYER_LIMIT_EXCEEDED',
  'ORIGINAL_BUYER_DELETED',
  'RACE_DAY_CLOSED',
  'TICKET_NOT_VALID',
  'TICKET_TRANSFERRED',
  'SENDER_NO_LONGER_OWNER',
  'RATE_LIMITED',
  'NOT_FOUND',
]);

export function mapTransferErrorKey(code: TransferAnyError): TransferErrorMessageKey {
  if (KNOWN_ERROR_KEYS.has(code)) return code as TransferErrorMessageKey;
  return 'GENERIC';
}

export function isRecipientEmailFieldError(code: TransferAnyError): boolean {
  return code === 'INVALID_EMAIL' || code === 'SELF_TRANSFER' || code === 'FORBIDDEN';
}

export function scheduleTransferOutbox(tag: string): void {
  const database = db();
  const config = env();
  const gateways = buildPaymentGateways();
  after(async () => {
    try {
      const mailer = createSmtpMailer({ smtpUrl: config.SMTP_URL, from: config.MAIL_FROM });
      const handlers = createOutboxHandlers({
        db: database,
        mailer,
        gateways,
        siteUrl: config.SITE_URL,
        verifySecret: config.TICKET_SECRET,
        authSecret: config.AUTH_SECRET,
      });
      await runOutbox(database, handlers, {
        limit: 10,
        secretsToRedact: collectSecretsToRedact(config),
      });
    } catch (err) {
      // Never log payloads or tokens.
      console.error(
        `Background outbox run failed (${tag}):`,
        err instanceof Error ? err.name : 'UnknownError',
      );
    }
  });
}
