import { env } from '@/env';
import type { PaymentGatewayRegistry } from './gateways';
import { createSimulatorGateway } from './simulator';
import { createStripeGateway } from './stripe';

export function buildPaymentGateways(): PaymentGatewayRegistry {
  const config = env();
  const simulator = createSimulatorGateway({
    secret: config.PAYMENT_SIMULATOR_SECRET,
    siteUrl: config.SITE_URL,
  });
  if (config.STRIPE_SECRET_KEY && config.STRIPE_WEBHOOK_SECRET) {
    const stripe = createStripeGateway({
      secretKey: config.STRIPE_SECRET_KEY,
      webhookSecret: config.STRIPE_WEBHOOK_SECRET,
      siteUrl: config.SITE_URL,
    });
    return { simulator, stripe };
  }
  return { simulator };
}
