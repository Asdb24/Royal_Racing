export type OutboxKind =
  | 'order_paid_mail'
  | 'late_refund_mail'
  | 'ticket_cancelled_mail'
  | 'send_refund'
  | 'expire_payment'
  | 'transfer_invite_mail'
  | 'transfer_accepted_mail'
  | 'transfer_recalled_mail'
  | 'transfer_returned_mail'
  | 'transfer_cancelled_mail'
  | 'advance_waitlist'
  | 'waitlist_offer_mail'
  | 'waitlist_skipped_mail'
  | 'waitlist_cancelled_mail'
  | 'ballot_won_mail'
  | 'ballot_lost_mail'
  | 'ballot_expired_mail'
  | 'resale_sold_mail'
  | 'dispatch_race_alerts'
  | 'race_alert_mail';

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
  openedLotteries: number;
  drawnLotteries: number;
  expiredLotteries: number;
  expiredOrders: number;
  expiredResaleListings?: number;
  expiredTransfers: number;
  cancelledRaceDays: number;
  cleanedImportPreviews: number;
  cleanedRateLimits: number;
  waitlist?: { standsProcessed: number; totalOffered: number; totalExpiredOffers: number };
  outbox: RunOutboxResult;
}
