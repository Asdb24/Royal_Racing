import type { Db } from '@/db/client';
import {
  acceptTransfer,
  consumeTransferRateLimit,
  createTransfer,
  declineTransfer,
  recallTransfer,
  returnTransferredTicket,
  type AcceptTransferError,
  type CreateTransferError,
  type DeclineTransferError,
  type RecallTransferError,
  type ReturnTransferredTicketError,
} from '@/modules/tickets';

const TICKET_CODE_RE = /^T[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{11}$/;

export type ProcessCreateResult =
  | { ok: true; value: { transferId: number; toEmail: string; expiresAt: Date } }
  | { ok: false; error: CreateTransferError | 'RATE_LIMITED'; preservedEmail: string };

export async function processCreateTransfer(
  database: Db,
  input: {
    actorId: string;
    ticketCode: string;
    toEmail: string;
    ticketSecret?: string;
    skipRateLimit?: boolean;
  },
): Promise<ProcessCreateResult> {
  const preservedEmail = input.toEmail;
  const trimmedCode = input.ticketCode.trim();
  if (!TICKET_CODE_RE.test(trimmedCode)) {
    return { ok: false, error: 'NOT_FOUND', preservedEmail };
  }
  if (!input.skipRateLimit) {
    const allowed = await consumeTransferRateLimit(database, input.actorId);
    if (!allowed) {
      return { ok: false, error: 'RATE_LIMITED', preservedEmail };
    }
  }
  const result = await createTransfer(database, {
    actorId: input.actorId,
    ticketCode: trimmedCode,
    toEmail: input.toEmail,
    ticketSecret: input.ticketSecret,
  });
  if (!result.ok) {
    return { ok: false, error: result.error, preservedEmail };
  }
  return {
    ok: true,
    value: {
      transferId: result.value.transferId,
      toEmail: result.value.toEmail,
      expiresAt: result.value.expiresAt,
    },
  };
}

export async function processRecallTransfer(
  database: Db,
  input: { actorId: string; transferId: number },
): Promise<{ ok: true } | { ok: false; error: RecallTransferError }> {
  if (!Number.isInteger(input.transferId) || input.transferId < 1) {
    return { ok: false, error: 'NOT_FOUND' };
  }
  const result = await recallTransfer(database, input);
  return result.ok ? { ok: true } : { ok: false, error: result.error };
}

export async function processReturnTicket(
  database: Db,
  input: { actorId: string; ticketCode: string },
): Promise<
  | { ok: true; value: { ticketCode: string; raceDaySlug: string } }
  | { ok: false; error: ReturnTransferredTicketError }
> {
  const code = input.ticketCode.trim();
  if (!TICKET_CODE_RE.test(code)) {
    return { ok: false, error: 'NOT_FOUND' };
  }
  const result = await returnTransferredTicket(database, {
    actorId: input.actorId,
    ticketCode: code,
  });
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error };
}

export async function processAcceptTransfer(
  database: Db,
  input: { actorId: string; token: string },
): Promise<
  | { ok: true; value: { ticketCode: string; raceDaySlug: string; transferId: number } }
  | { ok: false; error: AcceptTransferError }
> {
  const result = await acceptTransfer(database, input);
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error };
}

export async function processDeclineTransfer(
  database: Db,
  input: { actorId: string; token: string },
): Promise<{ ok: true } | { ok: false; error: DeclineTransferError }> {
  const result = await declineTransfer(database, input);
  return result.ok ? { ok: true } : { ok: false, error: result.error };
}
