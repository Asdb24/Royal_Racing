import Stripe from 'stripe';
import { InvalidSignatureError, type Currency, type PaymentEvent, type RefundWebhookEvent } from './events';
import { GatewayUnavailableError } from './gateway-errors';
import type { GatewayRefundLookupInput, GatewayRefundResult, PaymentGateway, StartGatewayInput } from './gateways';

const DEFAULT_TOLERANCE_SECONDS = 300;
const MIN_SESSION_TTL_SECONDS = 1800;
const DEFAULT_STRIPE_TIMEOUT_MS = 15_000;
const MAX_REFUND_LOOKUP_PAGES = 20;

export interface StripeGatewayOptions {
  secretKey: string; webhookSecret: string; toleranceSeconds?: number; siteUrl?: string;
  clientConfig?: Pick<Stripe.StripeConfig, 'host' | 'port' | 'protocol' | 'timeout' | 'maxNetworkRetries'>;
}

function verifyStripeEvent(stripe: Stripe, body: string, headers: Headers, webhookSecret: string, toleranceSeconds: number): Stripe.Event {
  const sig = headers.get('stripe-signature');
  if (!sig) throw new InvalidSignatureError();
  try { return stripe.webhooks.constructEvent(body, sig, webhookSecret, toleranceSeconds); } catch { throw new InvalidSignatureError(); }
}

function mapStripePaymentEvent(event: Stripe.Event): PaymentEvent | null {
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    const session = event.data.object as Stripe.Checkout.Session;
    if (session.payment_status !== 'paid') return null;
    const upper = session.currency?.toUpperCase();
    const currency: Currency | null = upper === 'USD' || upper === 'JPY' ? upper : null;
    if (!currency || typeof session.amount_total !== 'number' || !Number.isSafeInteger(session.amount_total) || session.amount_total <= 0) return null;
    const chargeRef = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
    if (!chargeRef) return null;
    return {
      gateway: 'stripe', eventId: event.id, gatewayRef: session.id, type: 'succeeded',
      amountMinor: session.amount_total, currency, chargeRef, paidAt: new Date(event.created * 1000),
    };
  }
  if (event.type === 'checkout.session.async_payment_failed') {
    return { gateway: 'stripe', eventId: event.id, gatewayRef: (event.data.object as Stripe.Checkout.Session).id, type: 'declined' };
  }
  if (event.type === 'checkout.session.expired') {
    return { gateway: 'stripe', eventId: event.id, gatewayRef: (event.data.object as Stripe.Checkout.Session).id, type: 'expired' };
  }
  return null;
}

function mapStripeRefundEvent(event: Stripe.Event): RefundWebhookEvent | null {
  if (event.type !== 'refund.failed' && event.type !== 'refund.updated') return null;
  const refundObj = event.data.object as Stripe.Refund;
  if (event.type === 'refund.failed' || refundObj.status === 'failed' || refundObj.status === 'canceled') {
    return { gateway: 'stripe', eventId: event.id, gatewayRef: refundObj.id, status: 'failed', reason: refundObj.failure_reason ?? undefined };
  }
  if (refundObj.status === 'succeeded') {
    return { gateway: 'stripe', eventId: event.id, gatewayRef: refundObj.id, status: 'succeeded' };
  }
  return null;
}

function isValidStripeReturnUrl(raw: string, allowedOrigin?: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    return !allowedOrigin || parsed.origin === allowedOrigin;
  } catch {
    return false;
  }
}

async function createStripeSession(stripe: Stripe, input: StartGatewayInput, allowedOrigin?: string) {
  if (!isValidStripeReturnUrl(input.returnUrl, allowedOrigin)) throw new RangeError('Invalid returnUrl or origin mismatch');
  const expiresAt = Math.max(Math.floor(Date.now() / 1000) + MIN_SESSION_TTL_SECONDS + 30, Math.floor(input.order.expiresAt.getTime() / 1000));
  const currency = input.order.currency.toLowerCase();
  const session = await stripe.checkout.sessions.create(
    {
      mode: 'payment', locale: input.locale, client_reference_id: input.order.orderCode,
      expires_at: expiresAt, success_url: input.returnUrl, cancel_url: input.returnUrl,
      line_items: input.order.lines.map((line) => ({
        quantity: line.quantity, price_data: { currency, unit_amount: line.unitMinor, product_data: { name: line.name } },
      })),
    },
    { idempotencyKey: `checkout:${input.order.paymentId}` },
  );
  if (!session.url) {
    if (session.id) {
      await stripe.checkout.sessions.expire(session.id).catch(() => {});
    }
    throw new GatewayUnavailableError('Stripe checkout session did not include a redirect URL', {
      orphanGatewayRef: session.id || undefined,
    });
  }
  return { ref: session.id, url: session.url };
}

function mapStripeRefundStatus(status: string | null | undefined): 'sent' | 'succeeded' | 'failed' {
  if (status === 'succeeded') return 'succeeded';
  if (status === 'failed' || status === 'canceled') return 'failed';
  return 'sent';
}

async function findStripeRefundByKey(
  stripe: Stripe,
  input: GatewayRefundLookupInput,
): Promise<GatewayRefundResult | null> {
  let startingAfter: string | undefined;
  let hasMore = false;
  for (let page = 0; page < MAX_REFUND_LOOKUP_PAGES; page++) {
    const listed = await stripe.refunds.list({
      payment_intent: input.chargeRef,
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    const match = listed.data.find((refundObj) => refundObj.metadata?.refund_key === input.key);
    if (match) return { ref: match.id, status: mapStripeRefundStatus(match.status) };
    hasMore = listed.has_more;
    if (!hasMore || listed.data.length === 0) break;
    startingAfter = listed.data[listed.data.length - 1]!.id;
  }
  if (hasMore) {
    throw new GatewayUnavailableError('Stripe refund lookup exceeded pagination limit');
  }
  return null;
}

function isNotFoundStripeError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const typed = err as { code?: string; statusCode?: number };
  return typed.code === 'resource_missing' || typed.statusCode === 404;
}

async function retrieveStripeRefund(stripe: Stripe, ref: string): Promise<GatewayRefundResult | null> {
  try {
    const refundObj = await stripe.refunds.retrieve(ref);
    return { ref: refundObj.id, status: mapStripeRefundStatus(refundObj.status) };
  } catch (err) {
    if (isNotFoundStripeError(err)) return null;
    throw err;
  }
}

function isAlreadyClosedStripeError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code;
  return code === 'resource_missing' || /already expired|status of (?:complete|expired)|cannot be expired/i.test(err instanceof Error ? err.message : '');
}

export function createStripeGateway(options: StripeGatewayOptions): PaymentGateway {
  if (!/^(?:sk|rk)_test_/.test(options.secretKey)) throw new Error('Stripe secret key must be a test key (sk_test_ or rk_test_)');
  if (!options.webhookSecret.startsWith('whsec_')) throw new Error('Stripe webhook secret must start with whsec_');
  const allowedOrigin = options.siteUrl ? new URL(options.siteUrl).origin : undefined;
  const toleranceSeconds = options.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  const stripe = new Stripe(options.secretKey, {
    telemetry: false,
    timeout: options.clientConfig?.timeout ?? DEFAULT_STRIPE_TIMEOUT_MS,
    maxNetworkRetries: options.clientConfig?.maxNetworkRetries ?? 1,
    ...(options.clientConfig?.host ? { host: options.clientConfig.host } : {}),
    ...(options.clientConfig?.port !== undefined ? { port: options.clientConfig.port } : {}),
    ...(options.clientConfig?.protocol ? { protocol: options.clientConfig.protocol } : {}),
  });
  return {
    id: 'stripe',
    validateReturnUrl: (url) => isValidStripeReturnUrl(url, allowedOrigin),
    start: (input) => createStripeSession(stripe, input, allowedOrigin),
    parseWebhook: (req) => mapStripePaymentEvent(verifyStripeEvent(stripe, req.body, req.headers, options.webhookSecret, toleranceSeconds)),
    parseRefundWebhook: (req) => mapStripeRefundEvent(verifyStripeEvent(stripe, req.body, req.headers, options.webhookSecret, toleranceSeconds)),
    async expire(ref) {
      try { await stripe.checkout.sessions.expire(ref); } catch (err) { if (!isAlreadyClosedStripeError(err)) throw err; }
    },
    async refund(input) {
      const created = await stripe.refunds.create(
        { payment_intent: input.chargeRef, amount: input.amountMinor, metadata: { refund_key: input.key } },
        { idempotencyKey: input.key },
      );
      return { ref: created.id, status: mapStripeRefundStatus(created.status) };
    },
    getRefund: (ref) => retrieveStripeRefund(stripe, ref),
    findRefundByKey: (input) => findStripeRefundByKey(stripe, input),
  };
}
