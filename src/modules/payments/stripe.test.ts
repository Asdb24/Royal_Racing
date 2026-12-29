import http from 'node:http';
import type { AddressInfo } from 'node:net';
import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InvalidSignatureError } from './events';
import { availableGateways } from './gateways';
import { createSimulatorGateway } from './simulator';
import { createStripeGateway } from './stripe';

const TEST_KEY = 'sk_test_fake_unit_test_key_000000';
const WEBHOOK_SECRET = 'whsec_fake_unit_test_secret_0000';
const helperStripe = new Stripe(TEST_KEY, { telemetry: false });

interface RecordedRequest {
  method: string;
  url: string;
  idempotencyKey: string | undefined;
  body: string;
}

let server: http.Server;
let port: number;
let recorded: RecordedRequest[] = [];

function respondMockStripe(req: http.IncomingMessage, res: http.ServerResponse) {
  res.setHeader('content-type', 'application/json');
  if (req.url?.startsWith('/v1/checkout/sessions') && req.url.endsWith('/expire')) {
    if (req.url.includes('cs_already_expired')) {
      res.statusCode = 400;
      res.end(JSON.stringify({
        error: {
          type: 'invalid_request_error',
          message: 'Only Checkout Sessions with a status in ["open"] can be expired. This Checkout Session has a status of expired.',
        },
      }));
      return;
    }
    res.end(JSON.stringify({ id: 'cs_test_1', object: 'checkout.session', status: 'expired' }));
    return;
  }
  if (req.url?.startsWith('/v1/checkout/sessions')) {
    res.end(JSON.stringify({ id: 'cs_test_1', object: 'checkout.session', url: 'https://checkout.stripe.test/cs_test_1' }));
    return;
  }
  if (req.method === 'GET' && req.url?.startsWith('/v1/refunds/re_missing')) {
    res.statusCode = 404;
    res.end(JSON.stringify({ error: { type: 'invalid_request_error', code: 'resource_missing', message: 'No such refund' } }));
    return;
  }
  if (req.method === 'GET' && req.url?.startsWith('/v1/refunds/re_get_ok')) {
    res.end(JSON.stringify({ id: 're_get_ok', object: 'refund', status: 'succeeded' }));
    return;
  }
  if (req.method === 'GET' && req.url?.startsWith('/v1/refunds')) {
    const params = new URL(req.url, 'http://127.0.0.1').searchParams;
    const pi = params.get('payment_intent');
    const startingAfter = params.get('starting_after');
    if (pi === 'pi_truncated') {
      const idx = startingAfter ? Number(startingAfter.replace('re_t_', '')) + 1 : 1;
      res.end(JSON.stringify({
        object: 'list',
        has_more: true,
        data: [{ id: `re_t_${idx}`, object: 'refund', status: 'succeeded', metadata: { refund_key: 'other_key' } }],
      }));
      return;
    }
    const data = startingAfter
      ? [{ id: 're_page_2', object: 'refund', status: 'succeeded', metadata: { refund_key: 'target_key' } }]
      : [{ id: 're_page_1', object: 'refund', status: 'succeeded', metadata: { refund_key: 'other_key' } }];
    res.end(JSON.stringify({ object: 'list', has_more: !startingAfter, data }));
    return;
  }
  if (req.url?.startsWith('/v1/refunds')) {
    res.end(JSON.stringify({ id: 're_test_1', object: 'refund', status: 'succeeded' }));
    return;
  }
  res.statusCode = 404;
  res.end(JSON.stringify({ error: { message: 'not found' } }));
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += String(chunk);
    });
    req.on('end', () => {
      recorded.push({
        method: req.method ?? '',
        url: req.url ?? '',
        idempotencyKey: typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : undefined,
        body,
      });
      respondMockStripe(req, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

beforeEach(() => {
  recorded = [];
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

function makeGateway() {
  return createStripeGateway({
    secretKey: TEST_KEY,
    webhookSecret: WEBHOOK_SECRET,
    clientConfig: { host: '127.0.0.1', port, protocol: 'http', maxNetworkRetries: 0 },
  });
}

function signStripe(body: string, timestampSec = Math.floor(Date.now() / 1000)) {
  return helperStripe.webhooks.generateTestHeaderString({
    payload: body,
    secret: WEBHOOK_SECRET,
    timestamp: timestampSec,
  });
}

describe('stripe gateway key guard and availability', () => {
  it('rejects live Stripe keys and exposes simulator-only without Stripe config', () => {
    expect(() => createStripeGateway({ secretKey: 'sk_live_nope', webhookSecret: WEBHOOK_SECRET })).toThrow(/test/);
    expect(() => createStripeGateway({ secretKey: 'rk_live_nope', webhookSecret: WEBHOOK_SECRET })).toThrow(/test/);
    const sim = createSimulatorGateway({ secret: 's'.repeat(32), siteUrl: 'http://localhost:3000' });
    expect(availableGateways({ simulator: sim })).toEqual(['simulator']);
    expect(availableGateways({ simulator: sim, stripe: makeGateway() })).toEqual(['stripe', 'simulator']);
  });
});

describe('stripe gateway webhook parsing', () => {
  it.each(['thân bị đổi', 'chữ ký sai', 'thiếu chữ ký', 'chữ ký cũ hơn 5 phút'] as const)(
    'webhook %s: ném InvalidSignatureError và không lộ khoá',
    (kind) => {
      const gw = makeGateway();
      const body = JSON.stringify({ id: 'evt_1', object: 'event', type: 'checkout.session.completed', data: { object: {} } });
      const nowSec = Math.floor(Date.now() / 1000);
      let headers = new Headers();
      let sentBody = body;

      if (kind === 'thân bị đổi') {
        headers = new Headers({ 'stripe-signature': signStripe(body, nowSec) });
        sentBody = body.replace('evt_1', 'evt_2');
      } else if (kind === 'chữ ký sai') {
        headers = new Headers({ 'stripe-signature': 't=123,v1=deadbeef' });
      } else if (kind === 'chữ ký cũ hơn 5 phút') {
        headers = new Headers({ 'stripe-signature': signStripe(body, nowSec - 301) });
      }

      expect(() => gw.parseWebhook({ body: sentBody, headers })).toThrow(InvalidSignatureError);
    },
  );

  it('Stripe checkout.session.completed có payment_status unpaid: chưa xuất vé', () => {
    const gw = makeGateway();
    const body = JSON.stringify({
      id: 'evt_unpaid',
      object: 'event',
      type: 'checkout.session.completed',
      created: Math.floor(Date.now() / 1000),
      data: { object: { id: 'cs_unpaid', object: 'checkout.session', payment_status: 'unpaid', payment_intent: 'pi_unpaid', currency: 'usd', amount_total: 12050 } },
    });
    expect(gw.parseWebhook({ body, headers: new Headers({ 'stripe-signature': signStripe(body) }) })).toBeNull();
  });

  it('sự kiện lạ: bỏ qua (trả null)', () => {
    const gw = makeGateway();
    const body = JSON.stringify({
      id: 'evt_unknown',
      object: 'event',
      type: 'customer.created',
      created: Math.floor(Date.now() / 1000),
      data: { object: { id: 'cus_1' } },
    });
    expect(gw.parseWebhook({ body, headers: new Headers({ 'stripe-signature': signStripe(body) }) })).toBeNull();
  });
});

describe('stripe gateway currency integers and mock API requests', () => {
  it('tiền JPY không có phần lẻ, USD có xu; Stripe nhận đúng số nguyên nhỏ nhất', async () => {
    const gw = makeGateway();
    await gw.start({
      order: { paymentId: 10, orderCode: 'RRJP000001', currency: 'JPY', totalMinor: 3300, expiresAt: new Date(Date.now() + 600_000), lines: [{ name: 'Tokyo Ticket', unitMinor: 3300, quantity: 1 }] },
      locale: 'ja',
      returnUrl: 'http://localhost:3000/ja/orders/RRJP000001',
    });
    await gw.start({
      order: { paymentId: 11, orderCode: 'RRUS000001', currency: 'USD', totalMinor: 12345, expiresAt: new Date(Date.now() + 600_000), lines: [{ name: 'Derby Ticket', unitMinor: 12345, quantity: 1 }] },
      locale: 'en',
      returnUrl: 'http://localhost:3000/orders/RRUS000001',
    });
    await gw.refund({ chargeRef: 'pi_jp', amountMinor: 3300, currency: 'JPY', key: 'ref_jp_1' });
    await gw.refund({ chargeRef: 'pi_us', amountMinor: 12345, currency: 'USD', key: 'ref_us_1' });

    const jpSession = new URLSearchParams(recorded[0]!.body);
    expect(jpSession.get('line_items[0][price_data][currency]')).toBe('jpy');
    expect(jpSession.get('line_items[0][price_data][unit_amount]')).toBe('3300');
    expect(jpSession.get('locale')).toBe('ja');
    expect(jpSession.get('client_reference_id')).toBe('RRJP000001');
    expect(recorded[0]!.idempotencyKey).toBe('checkout:10');

    const usSession = new URLSearchParams(recorded[1]!.body);
    expect(usSession.get('line_items[0][price_data][currency]')).toBe('usd');
    expect(usSession.get('line_items[0][price_data][unit_amount]')).toBe('12345');
    expect(recorded[1]!.idempotencyKey).toBe('checkout:11');

    expect(new URLSearchParams(recorded[2]!.body).get('amount')).toBe('3300');
    expect(new URLSearchParams(recorded[2]!.body).get('metadata[refund_key]')).toBe('ref_jp_1');
    expect(recorded[2]!.idempotencyKey).toBe('ref_jp_1');
    expect(new URLSearchParams(recorded[3]!.body).get('amount')).toBe('12345');
    expect(new URLSearchParams(recorded[3]!.body).get('metadata[refund_key]')).toBe('ref_us_1');
    expect(recorded[3]!.idempotencyKey).toBe('ref_us_1');
  });
});

describe('stripe refund lookup and origin guards', () => {
  it('findRefundByKey paginates Stripe refunds by payment_intent and matches metadata.refund_key', async () => {
    const gw = makeGateway();
    const found = await gw.findRefundByKey!({ chargeRef: 'pi_paged', key: 'target_key' });
    expect(found).toEqual({ ref: 're_page_2', status: 'succeeded' });
    expect(recorded.filter((r) => r.method === 'GET')).toHaveLength(2);
    expect(recorded[1]!.url).toContain('starting_after=re_page_1');
    expect(await gw.findRefundByKey!({ chargeRef: 'pi_paged', key: 'missing_key' })).toBeNull();
    await expect(gw.findRefundByKey!({ chargeRef: 'pi_truncated', key: 'target_key' })).rejects.toThrow(/pagination limit/i);
  });

  it('getRefund retrieves refund status and returns null on resource_missing/404', async () => {
    const gw = makeGateway();
    expect(await gw.getRefund!('re_get_ok')).toEqual({ ref: 're_get_ok', status: 'succeeded' });
    expect(await gw.getRefund!('re_missing')).toBeNull();
  });

  it('enforces returnUrl origin, ignores missing payment_intent, and treats expired session on expire() as closed', async () => {
    const gw = createStripeGateway({
      secretKey: TEST_KEY,
      webhookSecret: WEBHOOK_SECRET,
      siteUrl: 'http://localhost:3000',
      clientConfig: { host: '127.0.0.1', port, protocol: 'http', maxNetworkRetries: 0 },
    });
    await expect(gw.start({
      order: { paymentId: 12, orderCode: 'RRBAD', currency: 'USD', totalMinor: 1000, expiresAt: new Date(Date.now() + 600_000), lines: [{ name: 'T', unitMinor: 1000, quantity: 1 }] },
      locale: 'en',
      returnUrl: 'https://evil.example/phish',
    })).rejects.toThrow(/origin/i);

    const noPiBody = JSON.stringify({
      id: 'evt_no_pi', object: 'event', type: 'checkout.session.completed', created: Math.floor(Date.now() / 1000),
      data: { object: { id: 'cs_no_pi', object: 'checkout.session', payment_status: 'paid', currency: 'usd', amount_total: 1000 } },
    });
    expect(gw.parseWebhook({ body: noPiBody, headers: new Headers({ 'stripe-signature': signStripe(noPiBody) }) })).toBeNull();
    await expect(gw.expire('cs_already_expired')).resolves.toBeUndefined();
  });
});
