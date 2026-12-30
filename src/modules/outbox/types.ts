export type OutboxKind =
  | 'order_paid_mail'
  | 'late_refund_mail'
  | 'ticket_cancelled_mail'
  | 'send_refund'
  | 'expire_payment';

export interface EnqueueInput {
  kind: OutboxKind;
  payload: Record<string, unknown>;
  dedupeKey: string;
  notBefore?: Date;
}

export type OutboxHandler = (payload: Record<string, unknown>) => Promise<void>;
export type OutboxHandlers = Record<OutboxKind, OutboxHandler>;

export interface RunOutboxOptions {
  limit?: number;
  now?: Date;
  secretsToRedact?: readonly string[];
}

export interface RunOutboxResult {
  claimed: number;
  done: number;
  failed: number;
}

export interface RunJobsResult {
  expiredOrders: number;
  cancelledRaceDays: number;
  cleanedImportPreviews: number;
  cleanedRateLimits: number;
  outbox: RunOutboxResult;
}
