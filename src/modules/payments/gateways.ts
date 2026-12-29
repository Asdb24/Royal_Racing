import type {
  Currency,
  Gateway,
  Locale,
  PaymentEvent,
  RefundWebhookEvent,
} from './events';

export interface StartGatewayOrder {
  paymentId: number;
  orderCode: string;
  currency: Currency;
  totalMinor: number;
  expiresAt: Date;
  lines: ReadonlyArray<{
    name: string;
    unitMinor: number;
    quantity: number;
  }>;
}

export interface StartGatewayInput {
  order: StartGatewayOrder;
  locale: Locale;
  returnUrl: string;
}

export interface GatewayRefundInput {
  chargeRef: string;
  amountMinor: number;
  currency: Currency;
  key: string;
}

export interface GatewayRefundLookupInput {
  chargeRef: string;
  key: string;
}

export type GatewayRefundResult = {
  ref: string;
  status: 'sent' | 'succeeded' | 'failed';
};

export interface PaymentGateway {
  id: Gateway;
  validateReturnUrl?(returnUrl: string): boolean;
  start(input: StartGatewayInput): Promise<{ ref: string; url: string }>;
  parseWebhook(request: { body: string; headers: Headers }): PaymentEvent | null;
  parseRefundWebhook?(request: { body: string; headers: Headers }): RefundWebhookEvent | null;
  expire(ref: string): Promise<void>;
  refund(input: GatewayRefundInput): Promise<GatewayRefundResult>;
  getRefund?(ref: string): Promise<GatewayRefundResult | null>;
  findRefundByKey?(input: GatewayRefundLookupInput): Promise<GatewayRefundResult | null>;
}

export interface PaymentGatewayRegistry {
  simulator: PaymentGateway;
  stripe?: PaymentGateway;
}

export function availableGateways(registry: PaymentGatewayRegistry): Gateway[] {
  return registry.stripe ? ['stripe', 'simulator'] : ['simulator'];
}

export function getGateway(
  registry: PaymentGatewayRegistry,
  id: Gateway,
): PaymentGateway | null {
  if (id === 'simulator') return registry.simulator;
  return registry.stripe ?? null;
}
