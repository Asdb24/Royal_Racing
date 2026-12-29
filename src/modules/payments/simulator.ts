import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { InvalidSignatureError, type Currency, type RefundWebhookEvent } from './events';
import type { PaymentGateway } from './gateways';

const DEFAULT_TOLERANCE_SECONDS = 300;
export const SIMULATOR_SIGNATURE_HEADER = 'x-simulator-signature';

const nonBlank = () => z.string().min(1).refine((v) => v.trim().length > 0);

const simulatorEventSchema = z.discriminatedUnion('type', [
  z.object({
    id: nonBlank(), type: z.literal('payment.succeeded'), gatewayRef: nonBlank(),
    amountMinor: z.number().int().positive(), currency: z.enum(['USD', 'JPY']),
    chargeRef: nonBlank(), paidAt: z.string().datetime({ offset: true }),
    cardBrand: nonBlank().optional(), cardLast4: z.string().regex(/^\d{4}$/).optional(),
  }),
  z.object({ id: nonBlank(), type: z.literal('payment.declined'), gatewayRef: nonBlank() }),
  z.object({ id: nonBlank(), type: z.literal('payment.expired'), gatewayRef: nonBlank() }),
  z.object({ id: nonBlank(), type: z.literal('refund.failed'), gatewayRef: nonBlank(), reason: z.string().max(500).optional() }),
  z.object({ id: nonBlank(), type: z.literal('refund.succeeded'), gatewayRef: nonBlank() }),
]);

export function signSimulatorWebhook(body: string, secret: string, timestampSec = Math.floor(Date.now() / 1000)): string {
  const sig = createHmac('sha256', secret).update(`${timestampSec}.${body}`, 'utf8').digest('hex');
  return `t=${timestampSec},v1=${sig}`;
}

function verifySimulatorSignature(body: string, headerValue: string | null, secret: string, toleranceSeconds: number, nowSec: number): void {
  if (!headerValue || secret.length === 0) throw new InvalidSignatureError();
  let timestamp: number | null = null;
  let signatureHex: string | null = null;
  for (const part of headerValue.split(',')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key === 't' && /^\d+$/.test(val)) timestamp = Number(val);
    if (key === 'v1' && /^[a-f0-9]{64}$/i.test(val)) signatureHex = val.toLowerCase();
  }
  if (timestamp === null || signatureHex === null || Math.abs(nowSec - timestamp) > toleranceSeconds) {
    throw new InvalidSignatureError();
  }
  const expectedHex = createHmac('sha256', secret).update(`${timestamp}.${body}`, 'utf8').digest('hex');
  const actualBuf = Buffer.from(signatureHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    throw new InvalidSignatureError();
  }
}

function parseSimulatorPayload(body: string): z.infer<typeof simulatorEventSchema> | null {
  let raw: unknown;
  try { raw = JSON.parse(body); } catch { return null; }
  const parsed = simulatorEventSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function mapPaymentEvent(evt: z.infer<typeof simulatorEventSchema>) {
  if (evt.type === 'payment.succeeded') {
    return {
      gateway: 'simulator' as const, eventId: evt.id, gatewayRef: evt.gatewayRef, type: 'succeeded' as const,
      amountMinor: evt.amountMinor, currency: evt.currency, chargeRef: evt.chargeRef,
      paidAt: new Date(evt.paidAt), cardBrand: evt.cardBrand, cardLast4: evt.cardLast4,
    };
  }
  if (evt.type === 'payment.declined') {
    return { gateway: 'simulator' as const, eventId: evt.id, gatewayRef: evt.gatewayRef, type: 'declined' as const };
  }
  if (evt.type === 'payment.expired') {
    return { gateway: 'simulator' as const, eventId: evt.id, gatewayRef: evt.gatewayRef, type: 'expired' as const };
  }
  return null;
}

export interface SimulatorGatewayOptions {
  secret: string; siteUrl: string; toleranceSeconds?: number; now?: () => Date;
  onRefund?: (input: { chargeRef: string; amountMinor: number; currency: Currency; key: string }) => Promise<{ ref: string; status: 'sent' | 'succeeded' | 'failed' }>;
  onGetRefund?: (ref: string) => Promise<{ ref: string; status: 'sent' | 'succeeded' | 'failed' } | null>;
  onFindRefundByKey?: (input: { chargeRef: string; key: string }) => Promise<{ ref: string; status: 'sent' | 'succeeded' | 'failed' } | null>;
}

export function createSimulatorGateway(options: SimulatorGatewayOptions): PaymentGateway {
  const toleranceSeconds = options.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  const baseUrl = options.siteUrl.replace(/\/+$/, '');
  const nowSec = () => Math.floor((options.now ? options.now().getTime() : Date.now()) / 1000);
  const refundStore = new Map<string, { ref: string; status: 'sent' | 'succeeded' | 'failed' }>();
  const storeKey = (chargeRef: string, key: string) => `${chargeRef}:${key}`;
  const verify = (req: { body: string; headers: Headers }) => {
    verifySimulatorSignature(req.body, req.headers.get(SIMULATOR_SIGNATURE_HEADER), options.secret, toleranceSeconds, nowSec());
    return parseSimulatorPayload(req.body);
  };
  return {
    id: 'simulator',
    async start(input) {
      const ref = `sim_${input.order.paymentId}_${input.order.orderCode}`;
      const prefix = input.locale === 'en' ? '' : `/${input.locale}`;
      return { ref, url: `${baseUrl}${prefix}/pay/simulator/${encodeURIComponent(ref)}` };
    },
    parseWebhook(req) {
      const evt = verify(req);
      return evt ? mapPaymentEvent(evt) : null;
    },
    parseRefundWebhook(req): RefundWebhookEvent | null {
      const evt = verify(req);
      if (!evt || (evt.type !== 'refund.failed' && evt.type !== 'refund.succeeded')) return null;
      return {
        gateway: 'simulator', eventId: evt.id, gatewayRef: evt.gatewayRef,
        status: evt.type === 'refund.failed' ? 'failed' : 'succeeded',
        reason: evt.type === 'refund.failed' ? evt.reason : undefined,
      };
    },
    async expire() {},
    async refund(input) {
      const key = storeKey(input.chargeRef, input.key);
      if (options.onRefund) {
        const res = await options.onRefund(input);
        refundStore.set(key, res);
        return res;
      }
      const existing = refundStore.get(key);
      if (existing) return existing;
      const created = { ref: `sim_re_${input.key}`, status: 'succeeded' as const };
      refundStore.set(key, created);
      return created;
    },
    async getRefund(ref) {
      if (options.onGetRefund) return options.onGetRefund(ref);
      for (const entry of refundStore.values()) {
        if (entry.ref === ref) return entry;
      }
      return null;
    },
    async findRefundByKey(input) {
      if (options.onFindRefundByKey) return options.onFindRefundByKey(input);
      return refundStore.get(storeKey(input.chargeRef, input.key)) ?? null;
    },
  };
}
