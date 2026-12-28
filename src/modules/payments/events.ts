export type Gateway = 'stripe' | 'simulator';
export type Currency = 'USD' | 'JPY';
export type Locale = 'en' | 'ja' | 'vi';

export type PaymentEvent = {
  gateway: Gateway;
  eventId: string;
  gatewayRef: string;
} & (
  | {
      type: 'succeeded';
      amountMinor: number;
      currency: Currency;
      chargeRef: string;
      paidAt: Date;
      cardBrand?: string;
      cardLast4?: string;
    }
  | { type: 'declined' | 'expired' }
);

export type RefundWebhookEvent = {
  gateway: Gateway;
  eventId: string;
  gatewayRef: string;
  status: 'succeeded' | 'failed';
  reason?: string;
};

export type SettleOutcome =
  | 'PAID'
  | 'PAID_LATE'
  | 'REFUNDED'
  | 'DECLINED'
  | 'EXPIRED'
  | 'DUPLICATE'
  | 'UNKNOWN_PAYMENT';

export type SettleStep =
  | 'after_event_insert'
  | 'after_lock'
  | 'after_payment_update'
  | 'after_claims_update'
  | 'after_tickets_issue'
  | 'after_invoice_issue'
  | 'after_refund_insert'
  | 'after_outbox_enqueue';

export interface SettleHooks {
  onStep?: (step: SettleStep) => void | Promise<void>;
}

export class InvalidSignatureError extends Error {
  constructor() {
    super('Invalid webhook signature');
    this.name = 'InvalidSignatureError';
  }
}
